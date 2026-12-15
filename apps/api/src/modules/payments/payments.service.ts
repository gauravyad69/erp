import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money } from "@erp/core";
import {
  paymentAllocations,
  payments,
  tenants,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { AccountingService } from "../accounting/accounting.service.js";
import { AuditService } from "../kernel/audit.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { PurchasingService } from "../purchasing/purchasing.service.js";
import { SalesService } from "../sales/sales.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreatePaymentDto, Direction } from "./dto.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

interface ResolvedAllocation {
  invoiceId: string | null;
  billId: string | null;
  amountMinor: bigint;
  settledAfter: bigint;
  counterpartyId: string;
  counterpartyName: string;
  docTotalMinor: bigint;
}

/**
 * Payments public interface. Owns payment documents + allocations.
 * Posting a payment writes its GL journal through accounting's public
 * service (receipt: Dr cash / Cr AR; payment: Dr AP / Cr cash) in the same
 * transaction, and settles invoice/bill status via the owning module's
 * public service. Allocations must sum exactly to the payment amount
 * (unallocated advances are out of scope for v1).
 */
@Injectable()
export class PaymentsService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly accounting: AccountingService,
    private readonly sales: SalesService,
    private readonly purchasing: PurchasingService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  private async settledFor(tx: Tx, tenantId: string, doc: { invoiceId?: string; billId?: string }): Promise<bigint> {
    const conds = [
      eq(paymentAllocations.tenantId, tenantId),
      eq(payments.status, "posted"),
    ];
    if (doc.invoiceId) conds.push(eq(paymentAllocations.invoiceId, doc.invoiceId));
    if (doc.billId) conds.push(eq(paymentAllocations.billId, doc.billId));
    const [row] = await tx
      .select({ total: sql<string | null>`sum(${paymentAllocations.amountMinor})` })
      .from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(and(...conds));
    return BigInt(row?.total ?? "0");
  }

  private allocationAmount(
    alloc: { amountMinor?: string; amount?: string },
    currency: string,
    fallback: bigint,
  ): bigint {
    if (alloc.amountMinor) return BigInt(alloc.amountMinor);
    if (alloc.amount) return Money.fromDecimal(alloc.amount, currency).minor;
    return fallback;
  }

  async createPayment(tenantId: string, actorUserId: string, dto: CreatePaymentDto) {
    const direction: Direction = dto.direction;
    const paymentDate = dto.paymentDate ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = (dto.currency ?? tenant?.baseCurrency ?? "USD").toUpperCase();
      const amountMinor = dto.amountMinor
        ? BigInt(dto.amountMinor)
        : Money.fromDecimal(dto.amount, currency).minor;
      if (amountMinor <= 0n) throw new DomainError("VALIDATION", "Payment amount must be > 0");

      const account = await this.accounting.getAccountByCodeInTx(tx, tenantId, dto.accountCode ?? "1010");

      const resolved: ResolvedAllocation[] = [];
      const inFlight = new Map<string, bigint>();
      let allocatedTotal = 0n;
      let counterpartyId: string | null = null;
      let counterpartyName = "";

      for (const alloc of dto.allocations) {
        let entry: ResolvedAllocation;
        if (direction === "receipt") {
          if (!alloc.invoiceId || alloc.billId) {
            throw new DomainError("VALIDATION", "Receipt allocations need invoiceId (and no billId)");
          }
          const inv = await this.sales.getInvoiceInTx(tx, tenantId, alloc.invoiceId);
          if (inv.currency !== currency) {
            throw new DomainError("VALIDATION", `Invoice currency ${inv.currency} != payment currency ${currency}`);
          }
          if (inv.status !== "posted" && inv.status !== "partially_paid") {
            throw new DomainError("CONFLICT", `Invoice ${inv.number ?? inv.id} is ${inv.status}; cannot allocate`);
          }
          const settled = (await this.settledFor(tx, tenantId, { invoiceId: inv.id })) + (inFlight.get(inv.id) ?? 0n);
          const remaining = inv.totalMinor - settled;
          const amount = this.allocationAmount(alloc, currency, remaining < amountMinor - allocatedTotal ? remaining : amountMinor - allocatedTotal);
          if (amount <= 0n || amount > remaining) {
            throw new DomainError("OVER_ALLOCATION", `Allocation ${amount} exceeds open balance ${remaining} on invoice ${inv.number ?? inv.id}`);
          }
          inFlight.set(inv.id, (inFlight.get(inv.id) ?? 0n) + amount);
          entry = { invoiceId: inv.id, billId: null, amountMinor: amount, settledAfter: settled + amount, counterpartyId: inv.customerId, counterpartyName: inv.customerName, docTotalMinor: inv.totalMinor };
        } else {
          if (!alloc.billId || alloc.invoiceId) {
            throw new DomainError("VALIDATION", "Payment allocations need billId (and no invoiceId)");
          }
          const bill = await this.purchasing.getBillInTx(tx, tenantId, alloc.billId);
          if (bill.currency !== currency) {
            throw new DomainError("VALIDATION", `Bill currency ${bill.currency} != payment currency ${currency}`);
          }
          if (bill.status !== "posted" && bill.status !== "partially_paid") {
            throw new DomainError("CONFLICT", `Bill ${bill.number ?? bill.id} is ${bill.status}; cannot allocate`);
          }
          const settled = (await this.settledFor(tx, tenantId, { billId: bill.id })) + (inFlight.get(bill.id) ?? 0n);
          const remaining = bill.totalMinor - settled;
          const amount = this.allocationAmount(alloc, currency, remaining < amountMinor - allocatedTotal ? remaining : amountMinor - allocatedTotal);
          if (amount <= 0n || amount > remaining) {
            throw new DomainError("OVER_ALLOCATION", `Allocation ${amount} exceeds open balance ${remaining} on bill ${bill.number ?? bill.id}`);
          }
          inFlight.set(bill.id, (inFlight.get(bill.id) ?? 0n) + amount);
          entry = { invoiceId: null, billId: bill.id, amountMinor: amount, settledAfter: settled + amount, counterpartyId: bill.supplierId, counterpartyName: bill.supplierName, docTotalMinor: bill.totalMinor };
        }
        if (counterpartyId === null) {
          counterpartyId = entry.counterpartyId;
          counterpartyName = entry.counterpartyName;
        } else if (counterpartyId !== entry.counterpartyId) {
          throw new DomainError("VALIDATION", "All allocations on a payment must share one counterparty");
        }
        allocatedTotal += entry.amountMinor;
        resolved.push(entry);
      }

      if (allocatedTotal !== amountMinor) {
        throw new DomainError(
          "VALIDATION",
          `Allocations sum ${allocatedTotal} must equal payment amount ${amountMinor} (unallocated advances not supported)`,
        );
      }

      const [payment] = await tx
        .insert(payments)
        .values({
          tenantId,
          direction,
          counterpartyType: direction === "receipt" ? "customer" : "supplier",
          counterpartyId,
          counterpartyName,
          accountId: account.id,
          currency,
          amountMinor,
          fxRate: dto.fxRate ?? null,
          paymentDate,
          method: dto.method ?? "bank_transfer",
          reference: dto.reference ?? null,
          memo: dto.memo ?? "",
          status: "posted",
          createdBy: actorUserId,
          postedAt: new Date(),
        })
        .returning();
      if (!payment) throw new Error("payment insert failed");

      for (const a of resolved) {
        await tx.insert(paymentAllocations).values({
          tenantId,
          paymentId: payment.id,
          invoiceId: a.invoiceId,
          billId: a.billId,
          amountMinor: a.amountMinor,
        });
      }

      const journalLines =
        direction === "receipt"
          ? [
              { accountId: account.id, debitMinor: amountMinor, creditMinor: 0n, description: `Receipt ${payment.id}` },
              { accountId: (await this.accounting.getAccountByCodeInTx(tx, tenantId, "1100")).id, debitMinor: 0n, creditMinor: amountMinor, description: "Settlement of AR" },
            ]
          : [
              { accountId: (await this.accounting.getAccountByCodeInTx(tx, tenantId, "2000")).id, debitMinor: amountMinor, creditMinor: 0n, description: "Settlement of AP" },
              { accountId: account.id, debitMinor: 0n, creditMinor: amountMinor, description: `Payment ${payment.id}` },
            ];
      const journal = await this.accounting.postInTx(tx, {
        tenantId,
        actorUserId,
        postingDate: paymentDate,
        currency,
        fxRate: dto.fxRate,
        memo: dto.memo ?? (direction === "receipt" ? `Receipt from ${counterpartyName}` : `Payment to ${counterpartyName}`),
        sourceModule: "payments",
        sourceType: direction,
        sourceId: payment.id,
        lines: journalLines,
      });
      await tx.update(payments).set({ journalEntryId: journal.id }).where(eq(payments.id, payment.id));

      for (const a of resolved) {
        if (a.invoiceId) {
          await this.sales.setInvoiceSettlementInTx(tx, tenantId, a.invoiceId, a.settledAfter);
        } else if (a.billId) {
          await this.purchasing.setBillSettlementInTx(tx, tenantId, a.billId, a.settledAfter);
        }
      }

      const eventType = direction === "receipt" ? "payments.receipt.recorded.v1" : "payments.payment.recorded.v1";
      await this.outbox.emit(tx, {
        tenantId,
        type: eventType,
        aggregateType: "payment",
        aggregateId: payment.id,
        payload: {
          paymentId: payment.id,
          direction,
          counterpartyId,
          counterpartyName,
          amountMinor: amountMinor.toString(),
          currency,
          journalEntryId: journal.id,
          allocations: resolved.map((a) => ({ invoiceId: a.invoiceId, billId: a.billId, amountMinor: a.amountMinor.toString() })),
        },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: direction === "receipt" ? "payments.receipt.recorded" : "payments.payment.recorded",
        entityType: "payment",
        entityId: payment.id,
        after: { amountMinor: amountMinor.toString(), currency, counterpartyName },
      });

      return this.toView({ ...payment, journalEntryId: journal.id }, resolved, currency);
    });
  }

  /** Public lookup for the banking module (same tx). */
  async getPaymentInTx(tx: Tx, tenantId: string, paymentId: string) {
    const [row] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.tenantId, tenantId), eq(payments.id, paymentId)));
    if (!row) throw new DomainError("NOT_FOUND", `Payment ${paymentId} not found`);
    return row;
  }

  async voidPayment(tenantId: string, actorUserId: string, paymentId: string, postingDate?: string) {
    const date = postingDate ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const [payment] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.tenantId, tenantId), eq(payments.id, paymentId)))
        .for("update");
      if (!payment) throw new DomainError("NOT_FOUND", `Payment ${paymentId} not found`);
      if (payment.status !== "posted" || !payment.journalEntryId) {
        throw new DomainError("CONFLICT", `Only posted payments can be voided (is ${payment.status})`);
      }
      const reversal = await this.accounting.reverseInTx(tx, {
        tenantId,
        actorUserId,
        journalId: payment.journalEntryId,
        postingDate: date,
        memo: `Void payment ${payment.id}`,
      });
      await tx.update(payments).set({ status: "void" }).where(eq(payments.id, paymentId));

      const allocs = await tx
        .select()
        .from(paymentAllocations)
        .where(eq(paymentAllocations.paymentId, paymentId));
      for (const a of allocs) {
        if (a.invoiceId) {
          const settled = await this.settledFor(tx, tenantId, { invoiceId: a.invoiceId });
          await this.sales.setInvoiceSettlementInTx(tx, tenantId, a.invoiceId, settled);
        }
        if (a.billId) {
          const settled = await this.settledFor(tx, tenantId, { billId: a.billId });
          await this.purchasing.setBillSettlementInTx(tx, tenantId, a.billId, settled);
        }
      }
      await this.outbox.emit(tx, {
        tenantId,
        type: "payments.payment.voided.v1",
        aggregateType: "payment",
        aggregateId: paymentId,
        payload: { paymentId, reversalJournalId: reversal.id },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "payments.payment.voided",
        entityType: "payment",
        entityId: paymentId,
        after: { reversalJournalId: reversal.id },
      });
      return { ...payment, status: "void" as const };
    });
  }

  async listPayments(tenantId: string, direction?: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(payments)
        .where(
          direction === "receipt" || direction === "payment"
            ? and(eq(payments.tenantId, tenantId), eq(payments.direction, direction))
            : eq(payments.tenantId, tenantId),
        )
        .orderBy(desc(payments.createdAt))
        .limit(Math.min(200, Math.max(1, limit)));
      const out = [];
      for (const row of rows) {
        const allocs = await tx
          .select()
          .from(paymentAllocations)
          .where(eq(paymentAllocations.paymentId, row.id));
        out.push(this.toView(row, allocs, row.currency));
      }
      return out;
    });
  }

  async getPayment(tenantId: string, paymentId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.tenantId, tenantId), eq(payments.id, paymentId)));
      if (!row) throw new DomainError("NOT_FOUND", `Payment ${paymentId} not found`);
      const allocs = await tx
        .select()
        .from(paymentAllocations)
        .where(eq(paymentAllocations.paymentId, paymentId));
      return this.toView(row, allocs, row.currency);
    });
  }

  /** Documents with an open balance, for payment allocation UIs. */
  async openDocuments(tenantId: string, direction: Direction) {
    return withTenant(this.db, tenantId, async (tx) => {
      if (direction === "receipt") {
        const docs = await this.sales.listOpenInvoicesInTx(tx, tenantId);
        const out = [];
        for (const d of docs) {
          const settled = await this.settledFor(tx, tenantId, { invoiceId: d.id });
          const remaining = d.totalMinor - settled;
          if (remaining <= 0n) continue;
          out.push({
            type: "invoice" as const,
            id: d.id,
            number: d.number,
            counterpartyId: d.customerId,
            counterpartyName: d.customerName,
            status: d.status,
            currency: d.currency,
            totalMinor: d.totalMinor.toString(),
            total: Money.ofMinor(d.totalMinor, d.currency).toDecimalString(),
            settledMinor: settled.toString(),
            remainingMinor: remaining.toString(),
            remaining: Money.ofMinor(remaining, d.currency).toDecimalString(),
            dueDate: d.dueDate,
          });
        }
        return out;
      }
      const docs = await this.purchasing.listOpenBillsInTx(tx, tenantId);
      const out = [];
      for (const d of docs) {
        const settled = await this.settledFor(tx, tenantId, { billId: d.id });
        const remaining = d.totalMinor - settled;
        if (remaining <= 0n) continue;
        out.push({
          type: "bill" as const,
          id: d.id,
          number: d.number,
          counterpartyId: d.supplierId,
          counterpartyName: d.supplierName,
          status: d.status,
          currency: d.currency,
          totalMinor: d.totalMinor.toString(),
          total: Money.ofMinor(d.totalMinor, d.currency).toDecimalString(),
          settledMinor: settled.toString(),
          remainingMinor: remaining.toString(),
          remaining: Money.ofMinor(remaining, d.currency).toDecimalString(),
          dueDate: d.dueDate,
        });
      }
      return out;
    });
  }

  /** Remaining-balance AR aging (allocations-aware), bucketed per currency. */
  async arAgingReport(tenantId: string, asOf?: string) {
    const asOfDate = asOf ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const docs = await this.sales.listOpenInvoicesInTx(tx, tenantId);
      const byCurrency = new Map<string, Record<string, bigint>>();
      const bucketOf = (dueDate: string | null, postingDate: string | null): string => {
        const dueMs = Date.parse(dueDate ?? postingDate ?? asOfDate);
        const days = Math.floor((Date.parse(asOfDate) - dueMs) / 86_400_000);
        return days <= 0 ? "current" : days <= 30 ? "d1_30" : days <= 60 ? "d31_60" : days <= 90 ? "d61_90" : "over90";
      };
      for (const d of docs) {
        const settled = await this.settledFor(tx, tenantId, { invoiceId: d.id });
        const remaining = d.totalMinor - settled;
        if (remaining <= 0n) continue;
        const buckets = byCurrency.get(d.currency) ?? { current: 0n, d1_30: 0n, d31_60: 0n, d61_90: 0n, over90: 0n };
        const key = bucketOf(d.dueDate, d.postingDate);
        buckets[key] = (buckets[key] ?? 0n) + remaining;
        byCurrency.set(d.currency, buckets);
      }
      return {
        asOf: asOfDate,
        currencies: Object.fromEntries(
          [...byCurrency.entries()].map(([cur, buckets]) => [
            cur,
            Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, Money.ofMinor(v, cur).toDecimalString()])),
          ]),
        ),
      };
    });
  }

  /** Remaining-balance AP aging (allocations-aware), bucketed per currency. */
  async apAgingReport(tenantId: string, asOf?: string) {
    const asOfDate = asOf ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const docs = await this.purchasing.listOpenBillsInTx(tx, tenantId);
      const byCurrency = new Map<string, Record<string, bigint>>();
      const bucketOf = (dueDate: string | null, postingDate: string | null): string => {
        const dueMs = Date.parse(dueDate ?? postingDate ?? asOfDate);
        const days = Math.floor((Date.parse(asOfDate) - dueMs) / 86_400_000);
        return days <= 0 ? "current" : days <= 30 ? "d1_30" : days <= 60 ? "d31_60" : days <= 90 ? "d61_90" : "over90";
      };
      for (const d of docs) {
        const settled = await this.settledFor(tx, tenantId, { billId: d.id });
        const remaining = d.totalMinor - settled;
        if (remaining <= 0n) continue;
        const buckets = byCurrency.get(d.currency) ?? { current: 0n, d1_30: 0n, d31_60: 0n, d61_90: 0n, over90: 0n };
        const key = bucketOf(d.dueDate, d.postingDate);
        buckets[key] = (buckets[key] ?? 0n) + remaining;
        byCurrency.set(d.currency, buckets);
      }
      return {
        asOf: asOfDate,
        currencies: Object.fromEntries(
          [...byCurrency.entries()].map(([cur, buckets]) => [
            cur,
            Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, Money.ofMinor(v, cur).toDecimalString()])),
          ]),
        ),
      };
    });
  }

  private toView(
    row: typeof payments.$inferSelect,
    allocs: Array<{ invoiceId: string | null; billId: string | null; amountMinor: bigint }>,
    currency: string,
  ) {
    return {
      id: row.id,
      direction: row.direction,
      counterpartyType: row.counterpartyType,
      counterpartyId: row.counterpartyId,
      counterpartyName: row.counterpartyName,
      accountId: row.accountId,
      currency: row.currency,
      amountMinor: row.amountMinor.toString(),
      amount: Money.ofMinor(row.amountMinor, currency).toDecimalString(),
      paymentDate: row.paymentDate,
      method: row.method,
      reference: row.reference,
      memo: row.memo,
      status: row.status,
      journalEntryId: row.journalEntryId,
      createdAt: row.createdAt,
      allocations: allocs.map((a) => ({
        invoiceId: a.invoiceId,
        billId: a.billId,
        amountMinor: a.amountMinor.toString(),
        amount: Money.ofMinor(a.amountMinor, currency).toDecimalString(),
      })),
    };
  }
}
