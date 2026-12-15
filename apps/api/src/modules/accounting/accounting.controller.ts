import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AccountingService } from "./accounting.service.js";
import { CreateAccountDto, CreateJournalDto, ReverseJournalDto } from "./dto.js";
import { CurrentPrincipal, RequireIdempotency, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

@ApiTags("accounting")
@Controller("accounting")
export class AccountingController {
  constructor(private readonly accounting: AccountingService) {}

  @Get("accounts")
  @RequirePermission(PERMISSIONS.accountingReportRead)
  @ApiOperation({ summary: "Chart of accounts" })
  listAccounts(@CurrentPrincipal() principal: Principal) {
    return this.accounting.listAccounts(tenantOf(principal));
  }

  @Post("accounts")
  @RequirePermission(PERMISSIONS.accountingAccountManage)
  @ApiOperation({ summary: "Create account" })
  createAccount(@CurrentPrincipal() principal: Principal, @Body() dto: CreateAccountDto) {
    return this.accounting.createAccount(tenantOf(principal), principal.userId, dto);
  }

  @Get("periods")
  @RequirePermission(PERMISSIONS.accountingReportRead)
  @ApiOperation({ summary: "Fiscal periods" })
  listPeriods(@CurrentPrincipal() principal: Principal) {
    return this.accounting.listPeriods(tenantOf(principal));
  }

  @Post("periods/:id/close")
  @RequirePermission(PERMISSIONS.accountingPeriodClose)
  @ApiOperation({ summary: "Close a fiscal period" })
  closePeriod(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.accounting.closePeriod(tenantOf(principal), principal.userId, id);
  }

  @Get("journal-entries")
  @RequirePermission(PERMISSIONS.accountingJournalCreate)
  @ApiOperation({ summary: "List journals" })
  listJournals(@CurrentPrincipal() principal: Principal, @Query("limit") limit?: string) {
    return this.accounting.listJournals(tenantOf(principal), Number(limit ?? "50") || 50);
  }

  @Post("journal-entries")
  @RequirePermission(PERMISSIONS.accountingJournalCreate)
  @ApiOperation({ summary: "Create draft journal" })
  createJournal(@CurrentPrincipal() principal: Principal, @Body() dto: CreateJournalDto) {
    return this.accounting.createDraftJournal(tenantOf(principal), principal.userId, dto);
  }

  @Get("journal-entries/:id")
  @RequirePermission(PERMISSIONS.accountingJournalCreate)
  @ApiOperation({ summary: "Get journal with lines" })
  getJournal(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.accounting.getJournal(tenantOf(principal), id);
  }

  @Post("journal-entries/:id/post")
  @RequirePermission(PERMISSIONS.accountingJournalPost)
  @RequireIdempotency()
  @ApiOperation({ summary: "Post a draft journal (immutable thereafter)" })
  postJournal(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.accounting.postJournal(tenantOf(principal), principal.userId, id);
  }

  @Post("journal-entries/:id/reverse")
  @RequirePermission(PERMISSIONS.accountingJournalPost)
  @RequireIdempotency()
  @ApiOperation({ summary: "Reverse a posted journal into an open period" })
  reverseJournal(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: ReverseJournalDto,
  ) {
    return this.accounting.reverseJournal(
      tenantOf(principal),
      principal.userId,
      id,
      dto.postingDate ?? today(),
    );
  }

  @Get("trial-balance")
  @RequirePermission(PERMISSIONS.accountingReportRead)
  @ApiOperation({ summary: "Trial balance as of a date (posted journals only)" })
  trialBalance(@CurrentPrincipal() principal: Principal, @Query("asOf") asOf?: string) {
    return this.accounting.trialBalance(tenantOf(principal), asOf ?? today());
  }
}
