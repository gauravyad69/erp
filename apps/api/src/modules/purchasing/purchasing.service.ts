import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money, formatScaled, mulDecimalByMoney, parseDecimalScaled } from "@erp/core";
import {
  purchaseBillLines,
  purchaseBills,
  purchaseOrderLines,
  purchaseOrders,
  suppliers,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { AccountingService } from "../accounting/accounting.service.js";
import { InventoryService } from "../inventory/inventory.service.js";
import { AuditService } from "../kernel/audit.service.js";
import { NumberingService } from "../kernel/numbering.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateBillDto, CreatePurchaseOrderDto, ReceivePurchaseOrderDto } from "./dto.js";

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
    private readonly inventory: InventoryService,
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

  /* ------------------------------------------------ purchase orders */
  async createPurchaseOrder(tenantId: string, actorUserId: string, dto: CreatePurchaseOrderDto) {
    const currency = dto.currency.toUpperCase();
    return withTenant(this.db, tenantId, async (tx) => {
      const supplier = await this.resolveSupplier(tx, tenantId, dto);
      const resolved = [];
      for (const line of dto.lines) {
        await this.inventory.getItemInTx(tx, tenantId, line.itemId);
        const unitPriceMinor = line.unitPriceMinor
          ? BigInt(line.unitPriceMinor)
          : Money.fromDecimal(line.unitPrice ?? "", currency).minor;
        const total = mulDecimalByMoney(line.quantity, Money.ofMinor(unitPriceMinor, currency));
        resolved.push({
          itemId: line.itemId,
          description: line.description ?? "",
          quantity: line.quantity,
          unitPriceMinor,
          lineTotalMinor: total.minor,
        });
      }
      const totalMinor = resolved.reduce((s, l) => s + l.lineTotalMinor, 0n);
      if (totalMinor <= 0n) throw new DomainError("VALIDATION", "Purchase order total must be > 0");
      const number = await this.numbering.next(tx, tenantId, "PO");
      const [order] = await tx
        .insert(purchaseOrders)
        .values({
          tenantId,
          number,
          supplierId: supplier.id,
          currency,
          fxRate: dto.fxRate ?? null,
          totalMinor,
          status: "draft",
        })
        .returning();
      if (!order) throw new Error("purchase order insert failed");
      for (const line of resolved) {
        await tx.insert(purchaseOrderLines).values({ tenantId, orderId: order.id, ...line });
      }
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "purchasing.order.created",
        entityType: "purchase_order",
        entityId: order.id,
        after: { number, totalMinor: totalMinor.toString(), currency },
      });
      return { ...order, totalMinor: totalMinor.toString(), total: Money.ofMinor(totalMinor, currency).toDecimalString() };
    });
  }

  async confirmPurchaseOrder(tenantId: string, actorUserId: string, orderId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .update(purchaseOrders)
        .set({ status: "confirmed" })
        .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.id, orderId), eq(purchaseOrders.status, "draft")))
        .returning();
      if (!row) throw new DomainError("CONFLICT", `Purchase order ${orderId} is not in draft`);
      await this.outbox.emit(tx, {
        tenantId,
        type: "purchasing.order.confirmed.v1",
        aggregateType: "purchase_order",
        aggregateId: orderId,
        payload: { orderId, number: row.number },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "purchasing.order.confirmed",
        entityType: "purchase_order",
        entityId: orderId,
        after: { number: row.number },
      });
      return row;
    });
  }

  async listPurchaseOrders(tenantId: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.tenantId, tenantId))
        .orderBy(desc(purchaseOrders.createdAt))
        .limit(Math.min(200, Math.max(1, limit))),
    );
  }

  /** Public lookup (same tx) for sibling modules. */
  async getPurchaseOrderInTx(tx: Tx, tenantId: string, orderId: string) {
    const [row] = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.id, orderId)));
    if (!row) throw new DomainError("NOT_FOUND", `Purchase order ${orderId} not found`);
    return row;
  }

  async getPurchaseOrder(tenantId: string, orderId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const order = await this.getPurchaseOrderInTx(tx, tenantId, orderId);
      const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, orderId));
      return { ...order, lines };
    });
  }

  /**
   * Goods receipt against a confirmed PO: stocks items in via inventory
   * (inbound delivery) at PO line prices (or explicit unit costs) and
   * tracks received quantities. GL recognition happens on the purchase
   * bill, not here.
   */
  async receivePurchaseOrder(tenantId: string, actorUserId: string, orderId: string, dto: ReceivePurchaseOrderDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [order] = await tx
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.id, orderId)))
        .for("update");
      if (!order) throw new DomainError("NOT_FOUND", `Purchase order ${orderId} not found`);
      if (order.status !== "confirmed") {
        throw new DomainError("CONFLICT", `Purchase order is ${order.status}; only confirmed orders can be received`);
      }
      const poLines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, orderId));
      const byId = new Map(poLines.map((l) => [l.id, l]));
      const deliveryLines = [];
      for (const rl of dto.lines) {
        const line = byId.get(rl.orderLineId);
        if (!line) throw new DomainError("NOT_FOUND", `Order line ${rl.orderLineId} not found on this order`);
        if (!line.itemId) throw new DomainError("VALIDATION", "Order line has no itemId; cannot receive");
        const remaining = parseDecimalScaled(line.quantity) - parseDecimalScaled(line.receivedQuantity);
        if (parseDecimalScaled(rl.quantity) <= 0n || parseDecimalScaled(rl.quantity) > remaining) {
          throw new DomainError("VALIDATION", `Receipt quantity ${rl.quantity} exceeds remaining ${formatScaled(remaining)} on order line`);
        }
        deliveryLines.push({
          itemId: line.itemId,
          warehouseId: rl.warehouseId ?? dto.warehouseId,
          quantity: rl.quantity,
          unitCostMinor: rl.unitCostMinor ? BigInt(rl.unitCostMinor) : line.unitPriceMinor,
        });
      }
      const delivery = await this.inventory.createDeliveryInTx(tx, {
        tenantId,
        actorUserId,
        type: "inbound",
        referenceType: "purchase_order",
        referenceId: orderId,
        currency: order.currency,
        lines: deliveryLines,
      });
      for (const rl of dto.lines) {
        const line = byId.get(rl.orderLineId)!;
        const received = parseDecimalScaled(line.receivedQuantity) + parseDecimalScaled(rl.quantity);
        await tx
          .update(purchaseOrderLines)
          .set({ receivedQuantity: formatScaled(received) })
          .where(eq(purchaseOrderLines.id, line.id));
        line.receivedQuantity = formatScaled(received);
      }
      const fullyReceived = poLines.every(
        (l) => parseDecimalScaled(l.receivedQuantity) >= parseDecimalScaled(l.quantity),
      );
      if (fullyReceived) {
        await tx.update(purchaseOrders).set({ status: "received" }).where(eq(purchaseOrders.id, orderId));
      }
      return delivery;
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
