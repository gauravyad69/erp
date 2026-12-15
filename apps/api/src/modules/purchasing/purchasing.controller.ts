import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsDateString, IsOptional } from "class-validator";
import { PurchasingService } from "./purchasing.service.js";
import { CreateBillDto } from "./dto.js";
import { CurrentPrincipal, RequireIdempotency, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

export class VoidBillDto {
  @IsOptional()
  @IsDateString()
  postingDate?: string;
}

@ApiTags("purchasing")
@Controller("purchasing")
export class PurchasingController {
  constructor(private readonly purchasing: PurchasingService) {}

  @Post("bills")
  @RequirePermission(PERMISSIONS.purchasingBillPost)
  @RequireIdempotency()
  @ApiOperation({ summary: "Create + post purchase bill (Dr expense/asset, Cr AP)" })
  createBill(@CurrentPrincipal() principal: Principal, @Body() dto: CreateBillDto) {
    return this.purchasing.createBill(tenantOf(principal), principal.userId, dto);
  }

  @Get("bills")
  @RequirePermission(PERMISSIONS.purchasingBillCreate)
  @ApiOperation({ summary: "List purchase bills" })
  listBills(@CurrentPrincipal() principal: Principal, @Query("limit") limit?: string) {
    return this.purchasing.listBills(tenantOf(principal), Number(limit ?? "50") || 50);
  }

  @Post("bills/:id/void")
  @RequirePermission(PERMISSIONS.purchasingBillPost)
  @RequireIdempotency()
  @ApiOperation({ summary: "Void a posted bill (reversing journal)" })
  voidBill(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: VoidBillDto,
  ) {
    return this.purchasing.voidBill(tenantOf(principal), principal.userId, id, dto.postingDate);
  }
}
