import { Body, Controller, Get, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { InventoryService } from "./inventory.service.js";
import { CreateDeliveryDto, CreateItemDto, CreateStockMoveDto, CreateWarehouseDto } from "./dto.js";
import { CurrentPrincipal, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

@ApiTags("inventory")
@Controller("inventory")
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Post("items")
  @RequirePermission(PERMISSIONS.inventoryStockMove)
  @ApiOperation({ summary: "Create item" })
  createItem(@CurrentPrincipal() principal: Principal, @Body() dto: CreateItemDto) {
    return this.inventory.createItem(tenantOf(principal), principal.userId, dto);
  }

  @Get("items")
  @RequirePermission(PERMISSIONS.inventoryRead)
  @ApiOperation({ summary: "List items" })
  listItems(@CurrentPrincipal() principal: Principal) {
    return this.inventory.listItems(tenantOf(principal));
  }

  @Post("warehouses")
  @RequirePermission(PERMISSIONS.inventoryStockMove)
  @ApiOperation({ summary: "Create warehouse" })
  createWarehouse(@CurrentPrincipal() principal: Principal, @Body() dto: CreateWarehouseDto) {
    return this.inventory.createWarehouse(tenantOf(principal), principal.userId, dto);
  }

  @Get("warehouses")
  @RequirePermission(PERMISSIONS.inventoryRead)
  @ApiOperation({ summary: "List warehouses" })
  listWarehouses(@CurrentPrincipal() principal: Principal) {
    return this.inventory.listWarehouses(tenantOf(principal));
  }

  @Post("stock-moves")
  @RequirePermission(PERMISSIONS.inventoryStockMove)
  @ApiOperation({ summary: "Record append-only stock movement (derived on-hand)" })
  createMove(@CurrentPrincipal() principal: Principal, @Body() dto: CreateStockMoveDto) {
    return this.inventory.createStockMove(tenantOf(principal), principal.userId, dto);
  }

  @Post("deliveries")
  @RequirePermission(PERMISSIONS.inventoryStockMove)
  @ApiOperation({ summary: "Record a standalone delivery (inbound/outbound stock document)" })
  createDelivery(@CurrentPrincipal() principal: Principal, @Body() dto: CreateDeliveryDto) {
    return this.inventory.createDelivery(tenantOf(principal), principal.userId, dto);
  }

  @Get("deliveries")
  @RequirePermission(PERMISSIONS.inventoryRead)
  @ApiOperation({ summary: "List deliveries" })
  listDeliveries(@CurrentPrincipal() principal: Principal) {
    return this.inventory.listDeliveries(tenantOf(principal));
  }

  @Get("valuation")
  @RequirePermission(PERMISSIONS.inventoryRead)
  @ApiOperation({ summary: "Inventory valuation at weighted-average cost" })
  valuation(@CurrentPrincipal() principal: Principal) {
    return this.inventory.valuationReport(tenantOf(principal));
  }

  @Get("stock")
  @RequirePermission(PERMISSIONS.inventoryRead)
  @ApiOperation({ summary: "Derived on-hand balances" })
  stock(@CurrentPrincipal() principal: Principal) {
    return this.inventory.stockBalances(tenantOf(principal));
  }
}
