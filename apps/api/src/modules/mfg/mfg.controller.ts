import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { MfgService } from "./mfg.service.js";
import { CompleteWorkOrderDto, CreateBomDto, CreateWorkOrderDto } from "./dto.js";
import { CurrentPrincipal, RequireIdempotency, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

@ApiTags("manufacturing")
@Controller("mfg")
export class MfgController {
  constructor(private readonly mfg: MfgService) {}

  @Post("boms")
  @RequirePermission(PERMISSIONS.mfgBomManage)
  @ApiOperation({ summary: "Create BOM" })
  createBom(@CurrentPrincipal() principal: Principal, @Body() dto: CreateBomDto) {
    return this.mfg.createBom(tenantOf(principal), principal.userId, dto);
  }

  @Get("boms")
  @RequirePermission(PERMISSIONS.mfgWorkorderRead)
  @ApiOperation({ summary: "List BOMs" })
  listBoms(@CurrentPrincipal() principal: Principal) {
    return this.mfg.listBoms(tenantOf(principal));
  }

  @Get("boms/:id")
  @RequirePermission(PERMISSIONS.mfgWorkorderRead)
  @ApiOperation({ summary: "Get BOM with lines" })
  getBom(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.mfg.getBom(tenantOf(principal), id);
  }

  @Post("work-orders")
  @RequirePermission(PERMISSIONS.mfgWorkorderManage)
  @ApiOperation({ summary: "Create work order (draft)" })
  createWorkOrder(@CurrentPrincipal() principal: Principal, @Body() dto: CreateWorkOrderDto) {
    return this.mfg.createWorkOrder(tenantOf(principal), principal.userId, dto);
  }

  @Get("work-orders")
  @RequirePermission(PERMISSIONS.mfgWorkorderRead)
  @ApiOperation({ summary: "List work orders" })
  listWorkOrders(@CurrentPrincipal() principal: Principal) {
    return this.mfg.listWorkOrders(tenantOf(principal));
  }

  @Get("work-orders/:id")
  @RequirePermission(PERMISSIONS.mfgWorkorderRead)
  @ApiOperation({ summary: "Get work order with actual component lines" })
  getWorkOrder(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.mfg.getWorkOrder(tenantOf(principal), id);
  }

  @Post("work-orders/:id/start")
  @RequirePermission(PERMISSIONS.mfgWorkorderManage)
  @ApiOperation({ summary: "Start a work order" })
  start(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.mfg.startWorkOrder(tenantOf(principal), principal.userId, id);
  }

  @Post("work-orders/:id/complete")
  @RequirePermission(PERMISSIONS.mfgWorkorderManage)
  @RequireIdempotency()
  @ApiOperation({ summary: "Complete work order: consume components, produce finished stock, post valuation journal" })
  complete(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: CompleteWorkOrderDto,
  ) {
    return this.mfg.completeWorkOrder(tenantOf(principal), principal.userId, id, dto);
  }
}
