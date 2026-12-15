import { Body, Controller, ForbiddenException, Get, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { PaymentsService } from "./payments.service.js";
import { CreatePaymentDto, VoidPaymentDto, type Direction } from "./dto.js";
import { CurrentPrincipal, RequireIdempotency, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

@ApiTags("payments")
@Controller("payments")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @RequirePermission(PERMISSIONS.paymentsPaymentCreate)
  @RequireIdempotency()
  @ApiOperation({ summary: "Record a receipt (from customer) or payment (to supplier) allocated to open documents" })
  create(@CurrentPrincipal() principal: Principal, @Body() dto: CreatePaymentDto) {
    return this.payments.createPayment(tenantOf(principal), principal.userId, dto);
  }

  @Get()
  @RequirePermission(PERMISSIONS.paymentsPaymentRead)
  @ApiOperation({ summary: "List payments" })
  list(
    @CurrentPrincipal() principal: Principal,
    @Query("direction") direction?: string,
    @Query("limit") limit?: string,
  ) {
    return this.payments.listPayments(
      tenantOf(principal),
      direction,
      Number(limit ?? "50") || 50,
    );
  }

  @Get("open-documents")
  @RequirePermission(PERMISSIONS.paymentsPaymentRead)
  @ApiOperation({ summary: "Open invoices/bills with remaining balances, by direction" })
  openDocuments(
    @CurrentPrincipal() principal: Principal,
    @Query("direction") direction?: string,
  ) {
    const dir: Direction = direction === "payment" ? "payment" : "receipt";
    if (dir === "receipt" && !principal.permissions.includes(PERMISSIONS.salesInvoiceRead)) {
      throw new ForbiddenException("Missing permission: sales.invoice.read");
    }
    if (dir === "payment" && !principal.permissions.includes(PERMISSIONS.purchasingBillCreate)) {
      throw new ForbiddenException("Missing permission: purchasing.bill.create");
    }
    return this.payments.openDocuments(tenantOf(principal), dir);
  }

  @Get("reports/ar-aging")
  @RequirePermission(PERMISSIONS.paymentsPaymentRead)
  @ApiOperation({ summary: "Remaining-balance AR aging by currency bucket" })
  arAging(@CurrentPrincipal() principal: Principal, @Query("asOf") asOf?: string) {
    return this.payments.arAgingReport(tenantOf(principal), asOf);
  }

  @Get("reports/ap-aging")
  @RequirePermission(PERMISSIONS.paymentsPaymentRead)
  @ApiOperation({ summary: "Remaining-balance AP aging by currency bucket" })
  apAging(@CurrentPrincipal() principal: Principal, @Query("asOf") asOf?: string) {
    return this.payments.apAgingReport(tenantOf(principal), asOf);
  }

  @Get(":id")
  @RequirePermission(PERMISSIONS.paymentsPaymentRead)
  @ApiOperation({ summary: "Get payment with allocations" })
  get(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.payments.getPayment(tenantOf(principal), id);
  }

  @Post(":id/void")
  @RequirePermission(PERMISSIONS.paymentsPaymentVoid)
  @RequireIdempotency()
  @ApiOperation({ summary: "Void a payment (reversing journal + de-allocate documents)" })
  void(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: VoidPaymentDto,
  ) {
    return this.payments.voidPayment(tenantOf(principal), principal.userId, id, dto.postingDate);
  }
}
