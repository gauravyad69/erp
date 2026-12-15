import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money, formatScaled, mulDecimalByMoney, parseDecimalScaled } from "@erp/core";
import {
  bomLines,
  boms,
  tenants,
  workOrderLines,
  workOrders,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, desc, eq } from "drizzle-orm";
import { AccountingService } from "../accounting/accounting.service.js";
import { InventoryService } from "../inventory/inventory.service.js";
import { AuditService } from "../kernel/audit.service.js";
import { NumberingService } from "../kernel/numbering.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CompleteWorkOrderDto, CreateBomDto, CreateWorkOrderDto } from "./dto.js";

function divRoundHalfUp(num: bigint, den: bigint): bigint {
  const q = num / den;
  const r = num % den;
  return r * 2n >= den ? q + 1n : q;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Manufacturing (basic): BOMs + work orders. Completion stocks out
 * components at weighted-average cost, stocks in finished goods at the
 * computed unit cost, and posts Dr/Cr Inventory (1200) for total
 * component cost — all in one transaction.
 */
@Injectable()
export class MfgService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly accounting: AccountingService,
    private readonly inventory: InventoryService,
    private readonly numbering: NumberingService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  async createBom(tenantId: string, actorUserId: string, dto: CreateBomDto) {
    if (parseDecimalScaled(dto.outputQuantity) <= 0n) {
      throw new DomainError("VALIDATION", "outputQuantity must be positive");
    }
    return withTenant(this.db, tenantId, async (tx) => {
      await this.inventory.getItemInTx(tx, tenantId, dto.finishedItemId);
      for (const line of dto.lines) {
        await this.inventory.getItemInTx(tx, tenantId, line.componentItemId);
        if (line.warehouseId) await this.inventory.getWarehouseInTx(tx, tenantId, line.warehouseId);
        if (parseDecimalScaled(line.quantity) <= 0n) {
          throw new DomainError("VALIDATION", "BOM line quantity must be positive");
        }
      }
      const [bom] = await tx
        .insert(boms)
        .values({ tenantId, code: dto.code, finishedItemId: dto.finishedItemId, outputQuantity: dto.outputQuantity })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `BOM code ${dto.code} already exists`);
        });
      if (!bom) throw new Error("bom insert failed");
      for (const line of dto.lines) {
        await tx.insert(bomLines).values({
          tenantId,
          bomId: bom.id,
          componentItemId: line.componentItemId,
          warehouseId: line.warehouseId ?? null,
          quantity: line.quantity,
        });
      }
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "mfg.bom.created",
        entityType: "bom",
        entityId: bom.id,
        after: { code: dto.code, lines: dto.lines.length },
      });
      return this.loadBomInTx(tx, tenantId, bom.id);
    });
  }

  private async loadBomInTx(tx: Tx, tenantId: string, bomId: string) {
    const [bom] = await tx.select().from(boms).where(and(eq(boms.tenantId, tenantId), eq(boms.id, bomId)));
    if (!bom) throw new DomainError("NOT_FOUND", `BOM ${bomId} not found`);
    const lines = await tx.select().from(bomLines).where(eq(bomLines.bomId, bomId));
    return { ...bom, lines };
  }

  async listBoms(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx.select().from(boms).where(eq(boms.tenantId, tenantId)).orderBy(boms.code),
    );
  }

  async getBom(tenantId: string, bomId: string) {
    return withTenant(this.db, tenantId, async (tx) => this.loadBomInTx(tx, tenantId, bomId));
  }

  async createWorkOrder(tenantId: string, actorUserId: string, dto: CreateWorkOrderDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const bom = await this.loadBomInTx(tx, tenantId, dto.bomId);
      await this.inventory.getWarehouseInTx(tx, tenantId, dto.warehouseId);
      const outputQuantity = dto.outputQuantity ?? bom.outputQuantity;
      if (parseDecimalScaled(outputQuantity) <= 0n) {
        throw new DomainError("VALIDATION", "outputQuantity must be positive");
      }
      const number = await this.numbering.next(tx, tenantId, "WO");
      const [wo] = await tx
        .insert(workOrders)
        .values({
          tenantId,
          number,
          bomId: bom.id,
          finishedItemId: bom.finishedItemId,
          warehouseId: dto.warehouseId,
          outputQuantity,
          status: "draft",
          createdBy: actorUserId,
        })
        .returning();
      if (!wo) throw new Error("work order insert failed");
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "mfg.work_order.created",
        entityType: "work_order",
        entityId: wo.id,
        after: { number, bomCode: bom.code },
      });
      return wo;
    });
  }

  async startWorkOrder(tenantId: string, actorUserId: string, workOrderId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .update(workOrders)
        .set({ status: "in_progress" })
        .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.id, workOrderId), eq(workOrders.status, "draft")))
        .returning();
      if (!row) throw new DomainError("CONFLICT", `Work order ${workOrderId} is not in draft`);
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "mfg.work_order.started",
        entityType: "work_order",
        entityId: workOrderId,
        after: { number: row.number },
      });
      return row;
    });
  }

  async completeWorkOrder(tenantId: string, actorUserId: string, workOrderId: string, dto: CompleteWorkOrderDto) {
    const postingDate = dto.postingDate ?? today();
    return withTenant(this.db, tenantId, async (tx) => {
      const [wo] = await tx
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.id, workOrderId)))
        .for("update");
      if (!wo) throw new DomainError("NOT_FOUND", `Work order ${workOrderId} not found`);
      if (wo.status !== "in_progress") {
        throw new DomainError("CONFLICT", `Work order is ${wo.status}; only in-progress orders can complete`);
      }
      const bom = await this.loadBomInTx(tx, tenantId, wo.bomId);
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = (tenant?.baseCurrency ?? "USD").toUpperCase();

      const consumption: Array<{ itemId: string; warehouseId: string; quantity: string }> =
        dto.lines && dto.lines.length > 0
          ? dto.lines.map((l) => ({ itemId: l.itemId, warehouseId: l.warehouseId, quantity: l.quantity }))
          : bom.lines.map((l) => {
              const needed = divRoundHalfUp(
                parseDecimalScaled(l.quantity) * parseDecimalScaled(wo.outputQuantity),
                parseDecimalScaled(bom.outputQuantity),
              );
              return {
                itemId: l.componentItemId,
                warehouseId: l.warehouseId ?? wo.warehouseId,
                quantity: formatScaled(needed),
              };
            });

      let totalCost = 0n;
      const actuals: Array<{ itemId: string; warehouseId: string; quantity: string; unitCostMinor: bigint }> = [];
      for (const line of consumption) {
        if (parseDecimalScaled(line.quantity) <= 0n) continue;
        const { unitCostMinor } = await this.inventory.applyStockMoveInTx(tx, {
          tenantId,
          actorUserId,
          itemId: line.itemId,
          warehouseId: line.warehouseId,
          quantity: `-${line.quantity}`,
          unitCostMinor: 0n,
          currency,
          referenceType: "work_order",
          referenceId: wo.id,
        });
        const cost = mulDecimalByMoney(line.quantity, Money.ofMinor(unitCostMinor, currency));
        totalCost += cost.minor;
        actuals.push({ ...line, unitCostMinor });
        await tx.insert(workOrderLines).values({
          tenantId,
          workOrderId: wo.id,
          itemId: line.itemId,
          warehouseId: line.warehouseId,
          quantity: line.quantity,
          unitCostMinor,
        });
      }

      const outputScaled = parseDecimalScaled(wo.outputQuantity);
      const finishedUnitCost = totalCost <= 0n || outputScaled <= 0n ? 0n : divRoundHalfUp(totalCost * 10000n, outputScaled);
      await this.inventory.applyStockMoveInTx(tx, {
        tenantId,
        actorUserId,
        itemId: wo.finishedItemId,
        warehouseId: wo.warehouseId,
        quantity: wo.outputQuantity,
        unitCostMinor: finishedUnitCost,
        currency,
        referenceType: "work_order_output",
        referenceId: wo.id,
      });

      let journalId: string | null = null;
      if (totalCost > 0n) {
        const inventoryAccount = await this.accounting.getAccountByCodeInTx(tx, tenantId, "1200");
        const journal = await this.accounting.postInTx(tx, {
          tenantId,
          actorUserId,
          postingDate,
          currency,
          memo: `Work order ${wo.number} completion`,
          sourceModule: "mfg",
          sourceType: "work_order_completion",
          sourceId: wo.id,
          lines: [
            { accountId: inventoryAccount.id, debitMinor: totalCost, creditMinor: 0n, description: `Finished goods ${wo.number}` },
            { accountId: inventoryAccount.id, debitMinor: 0n, creditMinor: totalCost, description: `Components consumed ${wo.number}` },
          ],
        });
        journalId = journal.id;
      }

      const [updated] = await tx
        .update(workOrders)
        .set({ status: "completed", journalEntryId: journalId, completedAt: new Date() })
        .where(eq(workOrders.id, wo.id))
        .returning();
      await this.outbox.emit(tx, {
        tenantId,
        type: "mfg.work_order.completed.v1",
        aggregateType: "work_order",
        aggregateId: wo.id,
        payload: {
          workOrderId: wo.id,
          number: wo.number,
          costMinor: totalCost.toString(),
          finishedUnitCostMinor: finishedUnitCost.toString(),
          currency,
          journalEntryId: journalId,
        },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "mfg.work_order.completed",
        entityType: "work_order",
        entityId: wo.id,
        after: { number: wo.number, costMinor: totalCost.toString(), journalId },
      });
      return { ...(updated ?? wo), costMinor: totalCost.toString(), lines: actuals.map((a) => ({ ...a, unitCostMinor: a.unitCostMinor.toString() })) };
    });
  }

  async listWorkOrders(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx.select().from(workOrders).where(eq(workOrders.tenantId, tenantId)).orderBy(desc(workOrders.createdAt)),
    );
  }

  async getWorkOrder(tenantId: string, workOrderId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [wo] = await tx.select().from(workOrders).where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.id, workOrderId)));
      if (!wo) throw new DomainError("NOT_FOUND", `Work order ${workOrderId} not found`);
      const lines = await tx.select().from(workOrderLines).where(eq(workOrderLines.workOrderId, workOrderId));
      return {
        ...wo,
        lines: lines.map((l) => ({ ...l, unitCostMinor: l.unitCostMinor.toString() })),
      };
    });
  }
}
