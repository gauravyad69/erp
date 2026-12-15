import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError } from "@erp/core";
import { deliveryLines, deliveryOrders, items, stockMoves, warehouses, withTenant, type DbLike, type Tx } from "@erp/db";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../kernel/audit.service.js";
import { NumberingService } from "../kernel/numbering.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateDeliveryDto, CreateItemDto, CreateStockMoveDto, CreateWarehouseDto } from "./dto.js";

/** Decimal string -> scaled bigint (scale 10^4, matching numeric(19,4)); truncates beyond 4dp. */
function parseScaled4(value: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) throw new DomainError("VALIDATION", `Invalid quantity: ${value}`);
  const frac = (m[3] ?? "").padEnd(4, "0").slice(0, 4);
  const scaled = BigInt(m[2] ?? "0") * 10000n + BigInt(frac || "0");
  return m[1] === "-" ? -scaled : scaled;
}

/** round(num/den) half-up for non-negative num, positive den. */
function divRoundHalfUp(num: bigint, den: bigint): bigint {
  const q = num / den;
  const r = num % den;
  return r * 2n >= den ? q + 1n : q;
}

/**
 * Inventory public interface. Stock is append-only movements; on-hand is
 * always derived (SUM(quantity)), never a stored authoritative balance.
 * Item cost is a weighted average (minor units) maintained on stock-in
 * moves; stock-out moves are valued at the current average (COGS input).
 */
@Injectable()
export class InventoryService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly numbering: NumberingService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  async createItem(tenantId: string, actorUserId: string, dto: CreateItemDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(items)
        .values({
          tenantId,
          sku: dto.sku,
          name: dto.name,
          uom: dto.uom ?? "EA",
          ...(dto.avgCostMinor ? { avgCostMinor: BigInt(dto.avgCostMinor) } : {}),
        })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `SKU ${dto.sku} already exists`);
        });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "inventory.item.created",
        entityType: "item",
        entityId: row?.id ?? dto.sku,
        after: { sku: dto.sku, name: dto.name },
      });
      return row;
    });
  }

  async listItems(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx.select().from(items).where(eq(items.tenantId, tenantId)).orderBy(items.sku),
    );
  }

  async createWarehouse(tenantId: string, actorUserId: string, dto: CreateWarehouseDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(warehouses)
        .values({ tenantId, code: dto.code, name: dto.name })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Warehouse code ${dto.code} already exists`);
        });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "inventory.warehouse.created",
        entityType: "warehouse",
        entityId: row?.id ?? dto.code,
        after: { code: dto.code },
      });
      return row;
    });
  }

  async listWarehouses(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx.select().from(warehouses).where(eq(warehouses.tenantId, tenantId)).orderBy(warehouses.code),
    );
  }

  /** Public lookups for sibling modules (same tx). */
  async getItemInTx(tx: import("@erp/db").Tx, tenantId: string, itemId: string) {
    const [row] = await tx
      .select()
      .from(items)
      .where(and(eq(items.tenantId, tenantId), eq(items.id, itemId)));
    if (!row) throw new DomainError("NOT_FOUND", `Item ${itemId} not found`);
    return row;
  }

  async getWarehouseInTx(tx: import("@erp/db").Tx, tenantId: string, warehouseId: string) {
    const [row] = await tx
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, warehouseId)));
    if (!row) throw new DomainError("NOT_FOUND", `Warehouse ${warehouseId} not found`);
    return row;
  }

  /**
   * Apply a stock move inside the caller's transaction.
   * Stock-in (quantity > 0): valued at input unitCostMinor; item weighted
   * average cost is recomputed over total on-hand (all warehouses).
   * Stock-out (quantity < 0): valued at the item's current average cost.
   */
  async applyStockMoveInTx(
    tx: import("@erp/db").Tx,
    input: {
      tenantId: string;
      actorUserId: string;
      itemId: string;
      warehouseId: string;
      quantity: string;
      unitCostMinor: bigint;
      currency: string;
      referenceType?: string;
      referenceId?: string;
    },
  ) {
    const item = await this.getItemInTx(tx, input.tenantId, input.itemId);
    await this.getWarehouseInTx(tx, input.tenantId, input.warehouseId);
    const scaledQty = parseScaled4(input.quantity);
    if (scaledQty === 0n) throw new DomainError("VALIDATION", "quantity must be non-zero");

    let unitCostMinor = input.unitCostMinor;
    if (scaledQty > 0n) {
      const [sumRow] = await tx
        .select({ total: sql<string | null>`sum(${stockMoves.quantity})` })
        .from(stockMoves)
        .where(eq(stockMoves.itemId, input.itemId));
      const onHandBefore = parseScaled4(sumRow?.total ?? "0");
      const newOnHand = onHandBefore + scaledQty;
      const newAvg =
        onHandBefore <= 0n || newOnHand <= 0n
          ? unitCostMinor
          : divRoundHalfUp(onHandBefore * item.avgCostMinor + scaledQty * unitCostMinor, newOnHand);
      await tx.update(items).set({ avgCostMinor: newAvg }).where(eq(items.id, item.id));
    } else {
      unitCostMinor = item.avgCostMinor;
    }

    const [move] = await tx
      .insert(stockMoves)
      .values({
        tenantId: input.tenantId,
        itemId: input.itemId,
        warehouseId: input.warehouseId,
        quantity: input.quantity,
        unitCostMinor,
        currency: input.currency.toUpperCase(),
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        createdBy: input.actorUserId,
      })
      .returning();
    if (!move) throw new Error("stock move insert failed");
    await this.outbox.emit(tx, {
      tenantId: input.tenantId,
      type: "inventory.stock.moved.v1",
      aggregateType: "stock_move",
      aggregateId: move.id,
      payload: {
        stockMoveId: move.id,
        itemId: input.itemId,
        warehouseId: input.warehouseId,
        quantity: input.quantity,
        unitCostMinor: unitCostMinor.toString(),
      },
    });
    await this.audit.record(tx, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      action: "inventory.stock.moved",
      entityType: "stock_move",
      entityId: move.id,
      after: { itemId: input.itemId, quantity: input.quantity, unitCostMinor: unitCostMinor.toString() },
    });
    return { move, unitCostMinor };
  }

  async createStockMove(tenantId: string, actorUserId: string, dto: CreateStockMoveDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const { move } = await this.applyStockMoveInTx(tx, {
        tenantId,
        actorUserId,
        itemId: dto.itemId,
        warehouseId: dto.warehouseId,
        quantity: dto.quantity,
        unitCostMinor: BigInt(dto.unitCostMinor ?? "0"),
        currency: dto.currency ?? "USD",
        referenceType: dto.referenceType,
        referenceId: dto.referenceId,
      });
      return move;
    });
  }

  /**
   * Create a delivery document inside the caller's transaction: applies one
   * stock move per line (outbound at weighted-average cost, inbound at the
   * supplied unit cost) and records the delivery. No GL journal here —
   * sales COGS/valuation post at invoice/work-order time.
   */
  async createDeliveryInTx(
    tx: Tx,
    input: {
      tenantId: string;
      actorUserId: string;
      type: "inbound" | "outbound";
      referenceType: "none" | "sales_order" | "purchase_order";
      referenceId?: string;
      currency: string;
      lines: Array<{ itemId: string; warehouseId: string; quantity: string; unitCostMinor?: bigint }>;
    },
  ) {
    if (input.lines.length === 0) throw new DomainError("VALIDATION", "Delivery needs at least one line");
    const number = await this.numbering.next(tx, input.tenantId, "DLV");
    const [delivery] = await tx
      .insert(deliveryOrders)
      .values({
        tenantId: input.tenantId,
        number,
        type: input.type,
        referenceType: input.referenceType,
        referenceId: input.referenceId ?? null,
        status: "posted",
        createdBy: input.actorUserId,
      })
      .returning();
    if (!delivery) throw new Error("delivery insert failed");

    const lineViews = [];
    for (const line of input.lines) {
      if (parseScaled4(line.quantity) <= 0n) {
        throw new DomainError("VALIDATION", "Delivery line quantity must be positive");
      }
      const signed = input.type === "outbound" ? `-${line.quantity}` : line.quantity;
      const { unitCostMinor } = await this.applyStockMoveInTx(tx, {
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        itemId: line.itemId,
        warehouseId: line.warehouseId,
        quantity: signed,
        unitCostMinor: line.unitCostMinor ?? 0n,
        currency: input.currency,
        referenceType: "delivery",
        referenceId: delivery.id,
      });
      await tx.insert(deliveryLines).values({
        tenantId: input.tenantId,
        deliveryId: delivery.id,
        itemId: line.itemId,
        warehouseId: line.warehouseId,
        quantity: line.quantity,
        unitCostMinor,
      });
      lineViews.push({ itemId: line.itemId, warehouseId: line.warehouseId, quantity: line.quantity, unitCostMinor: unitCostMinor.toString() });
    }

    await this.outbox.emit(tx, {
      tenantId: input.tenantId,
      type: "inventory.delivery.posted.v1",
      aggregateType: "delivery_order",
      aggregateId: delivery.id,
      payload: {
        deliveryId: delivery.id,
        number,
        deliveryType: input.type,
        referenceType: input.referenceType,
        referenceId: input.referenceId ?? null,
      },
    });
    await this.audit.record(tx, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      action: "inventory.delivery.posted",
      entityType: "delivery_order",
      entityId: delivery.id,
      after: { number, type: input.type, referenceType: input.referenceType },
    });
    return { ...delivery, lines: lineViews };
  }

  async createDelivery(tenantId: string, actorUserId: string, dto: CreateDeliveryDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      if (dto.type === "inbound") {
        for (const line of dto.lines) {
          if (!line.unitCostMinor) {
            throw new DomainError("VALIDATION", "Inbound deliveries require unitCostMinor per line");
          }
        }
      }
      return this.createDeliveryInTx(tx, {
        tenantId,
        actorUserId,
        type: dto.type,
        referenceType: "none",
        currency: dto.currency ?? "USD",
        lines: dto.lines.map((l) => ({
          itemId: l.itemId,
          warehouseId: l.warehouseId,
          quantity: l.quantity,
          unitCostMinor: l.unitCostMinor ? BigInt(l.unitCostMinor) : undefined,
        })),
      });
    });
  }

  async listDeliveries(tenantId: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(deliveryOrders)
        .where(eq(deliveryOrders.tenantId, tenantId))
        .orderBy(deliveryOrders.createdAt)
        .limit(Math.min(200, Math.max(1, limit))),
    );
  }

  /** On-hand valuation at weighted-average cost, per item and total (base currency assumption: avg costs are booked in tenant base currency). */
  async valuationReport(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const { tenants } = await import("@erp/db");
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = tenant?.baseCurrency ?? "USD";
      const itemRows = await tx.select().from(items).where(eq(items.tenantId, tenantId));
      const balances = await tx
        .select({ itemId: stockMoves.itemId, quantity: sql<string>`sum(${stockMoves.quantity})` })
        .from(stockMoves)
        .where(eq(stockMoves.tenantId, tenantId))
        .groupBy(stockMoves.itemId);
      const qtyByItem = new Map(balances.map((b) => [b.itemId, b.quantity ?? "0"]));
      let totalMinor = 0n;
      const rows = itemRows.map((item) => {
        const qty = qtyByItem.get(item.id) ?? "0";
        const valueMinor = divRoundHalfUp(parseScaled4(qty) * item.avgCostMinor, 10000n);
        totalMinor += valueMinor;
        return {
          itemId: item.id,
          sku: item.sku,
          name: item.name,
          uom: item.uom,
          quantity: qty,
          avgCostMinor: item.avgCostMinor.toString(),
          valueMinor: valueMinor.toString(),
        };
      });
      const { Money } = await import("@erp/core");
      return {
        currency,
        rows,
        totalMinor: totalMinor.toString(),
        total: Money.ofMinor(totalMinor, currency).toDecimalString(),
      };
    });
  }

  async stockBalances(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select({
          itemId: stockMoves.itemId,
          warehouseId: stockMoves.warehouseId,
          quantity: sql<string>`sum(${stockMoves.quantity})`,
        })
        .from(stockMoves)
        .where(eq(stockMoves.tenantId, tenantId))
        .groupBy(stockMoves.itemId, stockMoves.warehouseId);
      const itemRows = await tx.select().from(items).where(eq(items.tenantId, tenantId));
      const whRows = await tx.select().from(warehouses).where(eq(warehouses.tenantId, tenantId));
      const itemById = new Map(itemRows.map((i) => [i.id, i]));
      const whById = new Map(whRows.map((w) => [w.id, w]));
      return rows.map((r) => ({
        itemId: r.itemId,
        sku: itemById.get(r.itemId)?.sku ?? null,
        itemName: itemById.get(r.itemId)?.name ?? null,
        warehouseId: r.warehouseId,
        warehouseCode: whById.get(r.warehouseId)?.code ?? null,
        quantity: r.quantity,
      }));
    });
  }
}
