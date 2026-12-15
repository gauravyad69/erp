import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError } from "@erp/core";
import { items, stockMoves, warehouses, withTenant, type DbLike } from "@erp/db";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../kernel/audit.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateItemDto, CreateStockMoveDto, CreateWarehouseDto } from "./dto.js";

/**
 * Inventory public interface. Stock is append-only movements; on-hand is
 * always derived (SUM(quantity)), never a stored authoritative balance.
 */
@Injectable()
export class InventoryService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  async createItem(tenantId: string, actorUserId: string, dto: CreateItemDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(items)
        .values({ tenantId, sku: dto.sku, name: dto.name, uom: dto.uom ?? "EA" })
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

  async createStockMove(tenantId: string, actorUserId: string, dto: CreateStockMoveDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [item] = await tx
        .select()
        .from(items)
        .where(and(eq(items.tenantId, tenantId), eq(items.id, dto.itemId)));
      if (!item) throw new DomainError("NOT_FOUND", `Item ${dto.itemId} not found`);
      const [warehouse] = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.id, dto.warehouseId)));
      if (!warehouse) throw new DomainError("NOT_FOUND", `Warehouse ${dto.warehouseId} not found`);
      if (dto.quantity === "0" || dto.quantity === "0.0000") {
        throw new DomainError("VALIDATION", "quantity must be non-zero");
      }
      const [move] = await tx
        .insert(stockMoves)
        .values({
          tenantId,
          itemId: dto.itemId,
          warehouseId: dto.warehouseId,
          quantity: dto.quantity,
          unitCostMinor: BigInt(dto.unitCostMinor ?? "0"),
          currency: (dto.currency ?? "USD").toUpperCase(),
          referenceType: dto.referenceType ?? null,
          referenceId: dto.referenceId ?? null,
          createdBy: actorUserId,
        })
        .returning();
      if (!move) throw new Error("stock move insert failed");
      await this.outbox.emit(tx, {
        tenantId,
        type: "inventory.stock.moved.v1",
        aggregateType: "stock_move",
        aggregateId: move.id,
        payload: {
          stockMoveId: move.id,
          itemId: dto.itemId,
          warehouseId: dto.warehouseId,
          quantity: dto.quantity,
        },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "inventory.stock.moved",
        entityType: "stock_move",
        entityId: move.id,
        after: { itemId: dto.itemId, quantity: dto.quantity },
      });
      return move;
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
