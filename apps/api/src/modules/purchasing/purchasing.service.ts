import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money, mulDecimalByMoney } from "@erp/core";
import {
  purchaseBillLines,
  purchaseBills,
  suppliers,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { AccountingService } from "../accounting/accounting.service.js";
import { AuditService } from "../kernel/audit.service.js";
import { NumberingService } from "../kernel/numbering.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateBillDto } from "./dto.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Purchasing public interface. Posting a bill = Dr expense/asset per line,
 * Cr AP (2000), via accounting's public service in the same transaction.
 */
@Injectable()
export class PurchasingService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly accounting: AccountingService,
    private readonly numbering: NumberingService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  private async resolveSupplier(
    tx: Tx,
    tenantId: string,
    input: { supplierId?: string; supplierName?: string },
  ) {
    if (input.supplierId) {
      const [row] = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.id, input.supplierId)));
      if (!row) throw new DomainError("NOT_FOUND", `Supplier ${input.supplierId} not found`);
      return row;
    }
    const name = input.supplierName?.trim();
    if (!name) throw new DomainError("VALIDATION", "supplierId or supplierName is required");
    const [existing] = await tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.name, name)));
    if (existing) return existing;
    const code = await this.numbering.next(tx, tenantId, "SUP", 4);
    const [created] = await tx.insert(suppliers).values({ tenantId, code, name }).returning();
    if (!created) throw new DomainError("CONFLICT", `Supplier ${name} could not be created`);
    return created;
  }

  async createBill(tenantId: string, actorUserId: string, dto: CreateBillDto) {
    const currency = dto.currency.toUpperCase();
    const postingDate = dto.postingDate ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const supplier = await this.resolveSupplier(tx, tenantId, dto);
      const resolved = [];
      for (const line of dto.lines) {
        const acct = await this.accounting.getAccountByCodeInTx(tx, tenantId, line.accountCode);
        const unitPriceMinor = line.unitPriceMinor
          ? BigInt(line.unitPriceMinor)
          : Money.fromDecimal(line.unitPrice ?? "", currency).minor;
        const total = mulDecimalByMoney(line.quantity, Money.ofMinor(unitPriceMinor, currency));
        resolved.push({
          accountId: acct.id,
          description: line.description ?? "",
          quantity: line.quantity,
          unitPriceMinor,
          lineTotalMinor: total.minor,
        });
      }
      const totalMinor = resolved.reduce((s, l) => s + l.lineTotalMinor, 0n);
      if (totalMinor <= 0n) throw new DomainError("VALIDATION", "Bill total must be > 0");

      const [bill] = await tx
        .insert(purchaseBills)
        .values({
          tenantId,
          supplierId: supplier.id,
          supplierName: supplier.name,
          currency,
          totalMinor,
          status: "posted",
          number: await this.numbering.next(tx, tenantId, "BILL"),
          postingDate,
          dueDate: dto.dueDate ?? null,
          createdBy: actorUserId,
          postedAt: new Date(),
        })
        .returning();
      if (!bill) throw new Error("bill insert failed");

      for (const line of resolved) {
        await tx.insert(purchaseBillLines).values({
          tenantId,
          billId: bill.id,
          accountId: line.accountId,
          description: line.description,
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceMinor,
          lineTotalMinor: line.lineTotalMinor,
        });
      }

      const ap = await this.accounting.getAccountByCodeInTx(tx, tenantId, "2000");
      const journal = await this.accounting.postInTx(tx, {
        tenantId,
        actorUserId,
        postingDate,
        currency,
        fxRate: dto.fxRate,
        memo: `Purchase bill ${bill.number}`,
        sourceModule: "purchasing",
        sourceType: "bill",
        sourceId: bill.id,
        lines: [
          ...resolved.map((l) => ({
            accountId: l.accountId,
            debitMinor: l.lineTotalMinor,
            creditMinor: 0n,
            description: l.description,
          })),
          { accountId: ap.id, debitMinor: 0n, creditMinor: totalMinor, description: `Bill ${bill.number}` },
        ],
      });
      await tx.update(purchaseBills).set({ journalEntryId: journal.id }).where(eq(purchaseBills.id, bill.id));
      await this.outbox.emit(tx, {
        tenantId,
        type: "purchasing.bill.posted.v1",
        aggregateType: "purchase_bill",
        aggregateId: bill.id,
        payload: { billId: bill.id, number: bill.number, totalMinor: totalMinor.toString(), currency, journalEntryId: journal.id },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "purchasing.bill.posted",
        entityType: "purchase_bill",
        entityId: bill.id,
        after: { number: bill.number, totalMinor: totalMinor.toString() },
      });
      return {
        id: bill.id,
        number: bill.number,
        supplierId: supplier.id,
        supplierName: supplier.name,
        status: bill.status,
        currency,
        totalMinor: totalMinor.toString(),
        total: Money.ofMinor(totalMinor, currency).toDecimalString(),
        journalEntryId: journal.id,
      };
    });
  }

  /** Public lookup for the payments module (same tx). */
  async getBillInTx(tx: Tx, tenantId: string, billId: string) {
    const [row] = await tx
      .select()
      .from(purchaseBills)
      .where(and(eq(purchaseBills.tenantId, tenantId), eq(purchaseBills.id, billId)));
    if (!row) throw new DomainError("NOT_FOUND", `Purchase bill ${billId} not found`);
    return row;
  }

  /** Open (posted / partially paid) bills for the payments module (same tx). */
  async listOpenBillsInTx(tx: Tx, tenantId: string) {
    return tx
      .select()
      .from(purchaseBills)
      .where(
        and(
          eq(purchaseBills.tenantId, tenantId),
          inArray(purchaseBills.status, ["posted", "partially_paid"]),
        ),
      )
      .orderBy(purchaseBills.dueDate, purchaseBills.createdAt);
  }

  /** Set bill settlement status from the payments module's settled total. */
  async setBillSettlementInTx(tx: Tx, tenantId: string, billId: string, settledMinor: bigint) {
    const bill = await this.getBillInTx(tx, tenantId, billId);
    if (bill.status === "void" || bill.status === "draft") return bill;
    const status =
      settledMinor <= 0n ? "posted" : settledMinor < bill.totalMinor ? "partially_paid" : "paid";
    const [updated] = await tx
      .update(purchaseBills)
      .set({ status })
      .where(eq(purchaseBills.id, billId))
      .returning();
    return updated ?? bill;
  }

  async listBills(tenantId: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(purchaseBills)
        .where(eq(purchaseBills.tenantId, tenantId))
        .orderBy(desc(purchaseBills.createdAt))
        .limit(Math.min(200, Math.max(1, limit)));
      return rows.map((r) => ({
        ...r,
        totalMinor: r.totalMinor.toString(),
        total: Money.ofMinor(r.totalMinor, r.currency).toDecimalString(),
      }));
    });
  }

  async voidBill(tenantId: string, actorUserId: string, billId: string, postingDate?: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [bill] = await tx
        .select()
        .from(purchaseBills)
        .where(and(eq(purchaseBills.tenantId, tenantId), eq(purchaseBills.id, billId)))
        .for("update");
      if (!bill) throw new DomainError("NOT_FOUND", `Purchase bill ${billId} not found`);
      if (bill.status !== "posted" || !bill.journalEntryId) {
        throw new DomainError("CONFLICT", `Only posted bills can be voided (is ${bill.status})`);
      }
      const reversal = await this.accounting.reverseInTx(tx, {
        tenantId,
        actorUserId,
        journalId: bill.journalEntryId,
        postingDate: postingDate ?? today(),
        memo: `Void bill ${bill.number}`,
      });
      const [updated] = await tx
        .update(purchaseBills)
        .set({ status: "void" })
        .where(eq(purchaseBills.id, billId))
        .returning();
      await this.outbox.emit(tx, {
        tenantId,
        type: "purchasing.bill.voided.v1",
        aggregateType: "purchase_bill",
        aggregateId: billId,
        payload: { billId, reversalJournalId: reversal.id },
      });
      return updated;
    });
  }
}
