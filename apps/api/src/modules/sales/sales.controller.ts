import { Body, Controller, ForbiddenException, Get, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsDateString, IsOptional } from "class-validator";
import { SalesService } from "./sales.service.js";
import { CreateInvoiceDto, CreateSalesOrderDto } from "./dto.js";
import { CurrentPrincipal, RequireIdempotency, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

export class PostInvoiceDto {
  @IsOptional()
  @IsDateString()
  postingDate?: string;
}

@ApiTags("sales")
@Controller("sales")
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Post("invoices")
  @RequirePermission(PERMISSIONS.salesInvoiceCreate)
  @RequireIdempotency()
  @ApiOperation({ summary: "Create invoice and issue it (posts Dr AR / Cr revenue), unless draft:true" })
  createInvoice(@CurrentPrincipal() principal: Principal, @Body() dto: CreateInvoiceDto) {
    // Issuing requires the issue permission too (checked again on /post).
    if (!dto.draft && !principal.permissions.includes(PERMISSIONS.salesInvoiceIssue)) {
      throw new ForbiddenException("Missing permission: sales.invoice.issue");
    }
    return this.sales.createInvoice(tenantOf(principal), principal.userId, dto);
  }

  @Get("invoices")
  @RequirePermission(PERMISSIONS.salesInvoiceRead)
  @ApiOperation({ summary: "List invoices" })
  listInvoices(@CurrentPrincipal() principal: Principal, @Query("limit") limit?: string) {
    return this.sales.listInvoices(tenantOf(principal), Number(limit ?? "50") || 50);
  }

  @Get("invoices/:id")
  @RequirePermission(PERMISSIONS.salesInvoiceRead)
  @ApiOperation({ summary: "Get invoice with lines" })
  getInvoice(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.sales.getInvoice(tenantOf(principal), id);
  }

  @Post("invoices/:id/post")
  @RequirePermission(PERMISSIONS.salesInvoiceIssue)
  @RequireIdempotency()
  @ApiOperation({ summary: "Issue a draft invoice" })
  postInvoice(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: PostInvoiceDto,
  ) {
    return this.sales.postInvoice(tenantOf(principal), principal.userId, id, dto.postingDate);
  }

  @Post("invoices/:id/void")
  @RequirePermission(PERMISSIONS.salesInvoiceIssue)
  @RequireIdempotency()
  @ApiOperation({ summary: "Void a posted invoice (reversing journal)" })
  voidInvoice(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: PostInvoiceDto,
  ) {
    return this.sales.voidInvoice(tenantOf(principal), principal.userId, id, dto.postingDate);
  }

  @Get("ar-aging")
  @RequirePermission(PERMISSIONS.salesInvoiceRead)
  @ApiOperation({ summary: "Accounts receivable aging buckets" })
  arAging(@CurrentPrincipal() principal: Principal, @Query("asOf") asOf?: string) {
    return this.sales.arAging(tenantOf(principal), asOf);
  }

  @Post("orders")
  @RequirePermission(PERMISSIONS.salesInvoiceCreate)
  @ApiOperation({ summary: "Create sales order (draft)" })
  createOrder(@CurrentPrincipal() principal: Principal, @Body() dto: CreateSalesOrderDto) {
    return this.sales.createSalesOrder(tenantOf(principal), principal.userId, dto);
  }

  @Get("orders")
  @RequirePermission(PERMISSIONS.salesInvoiceRead)
  @ApiOperation({ summary: "List sales orders" })
  listOrders(@CurrentPrincipal() principal: Principal, @Query("limit") limit?: string) {
    return this.sales.listSalesOrders(tenantOf(principal), Number(limit ?? "50") || 50);
  }

  @Post("orders/:id/confirm")
  @RequirePermission(PERMISSIONS.salesInvoiceIssue)
  @ApiOperation({ summary: "Confirm a draft sales order" })
  confirmOrder(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.sales.confirmSalesOrder(tenantOf(principal), principal.userId, id);
  }
}
