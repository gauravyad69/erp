import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { BankingService } from "./banking.service.js";
import { CreateBankAccountDto, ImportStatementDto, MatchStatementLineDto } from "./dto.js";
import { CurrentPrincipal, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

@ApiTags("banking")
@Controller("banking")
export class BankingController {
  constructor(private readonly banking: BankingService) {}

  @Post("accounts")
  @RequirePermission(PERMISSIONS.bankingAccountManage)
  @ApiOperation({ summary: "Create bank account (bound to a GL cash/bank account)" })
  createAccount(@CurrentPrincipal() principal: Principal, @Body() dto: CreateBankAccountDto) {
    return this.banking.createBankAccount(tenantOf(principal), principal.userId, dto);
  }

  @Get("accounts")
  @RequirePermission(PERMISSIONS.bankingRead)
  @ApiOperation({ summary: "List bank accounts" })
  listAccounts(@CurrentPrincipal() principal: Principal) {
    return this.banking.listBankAccounts(tenantOf(principal));
  }

  @Post("accounts/:id/import")
  @RequirePermission(PERMISSIONS.bankingStatementImport)
  @ApiOperation({ summary: "Import statement CSV (date,description,amount,reference)" })
  importStatement(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: ImportStatementDto,
  ) {
    return this.banking.importStatement(tenantOf(principal), principal.userId, id, dto);
  }

  @Get("accounts/:id/statement-lines")
  @RequirePermission(PERMISSIONS.bankingRead)
  @ApiOperation({ summary: "List statement lines (?unmatchedOnly=true)" })
  listLines(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Query("unmatchedOnly") unmatchedOnly?: string,
  ) {
    return this.banking.listStatementLines(tenantOf(principal), id, unmatchedOnly === "true");
  }

  @Post("statement-lines/:id/match")
  @RequirePermission(PERMISSIONS.bankingStatementMatch)
  @ApiOperation({ summary: "Match a statement line to a payment or journal" })
  match(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: MatchStatementLineDto,
  ) {
    return this.banking.matchStatementLine(tenantOf(principal), principal.userId, id, dto);
  }

  @Post("statement-lines/:id/unmatch")
  @RequirePermission(PERMISSIONS.bankingStatementMatch)
  @ApiOperation({ summary: "Clear matching on a statement line" })
  unmatch(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.banking.unmatchStatementLine(tenantOf(principal), principal.userId, id);
  }
}
