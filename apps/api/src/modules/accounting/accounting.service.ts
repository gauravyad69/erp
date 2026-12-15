import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money } from "@erp/core";
import {
  accounts,
  fiscalPeriods,
  journalEntries,
  journalLines,
  taxCodes,
  tenants,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import { AuditService } from "../kernel/audit.service.js";
import { NumberingService } from "../kernel/numbering.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateAccountDto, CreateJournalDto } from "./dto.js";

export interface PostLineInput {
  accountId: string;
  debitMinor: bigint;
  creditMinor: bigint;
  description?: string;
}

export interface PostInTxInput {
  tenantId: string;
  actorUserId: string;
  postingDate: string;
  currency: string;
  /** Base-currency per 1 unit of `currency` (decimal string, 8dp). Required when currency != tenant base. */
  fxRate?: string;
  memo: string;
  sourceModule?: string;
  sourceType?: string;
  sourceId?: string;
  lines: PostLineInput[];
}

const RATE_SCALE = 100_000_000n; // 10^8

/** Parse a positive fx-rate decimal string to scaled bigint (10^8). */
function parseRateScaled(rate: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(rate.trim());
  if (!m) throw new DomainError("VALIDATION", `Invalid fxRate: ${rate}`);
  const frac = (m[2] ?? "").padEnd(8, "0");
  return BigInt(m[1] ?? "0") * RATE_SCALE + BigInt(frac || "0");
}

function divRoundHalfUp(num: bigint, den: bigint): bigint {
  const q = num / den;
  const r = num % den;
  return r * 2n >= den ? q + 1n : q;
}

/**
 * Accounting public interface (the ONLY way other modules post to the GL).
 * Owns: chart of accounts, journals, periods, trial balance.
 * Invariants: see docs/specs/ledger.md — balanced, immutable once posted,
 * open-period only, postable leaf accounts only, idempotent per source.
 */
@Injectable()
export class AccountingService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly numbering: NumberingService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  /* ------------------------------------------------ accounts */
  async listAccounts(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx.select().from(accounts).where(eq(accounts.tenantId, tenantId)).orderBy(accounts.code),
    );
  }

  async createAccount(tenantId: string, actorUserId: string, dto: CreateAccountDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(accounts)
        .values({
          tenantId,
          code: dto.code,
          name: dto.name,
          type: dto.type,
          parentId: dto.parentId ?? null,
          isPostable: dto.isPostable ?? true,
        })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Account code ${dto.code} already exists`);
        });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "accounting.account.created",
        entityType: "account",
        entityId: row?.id ?? dto.code,
        after: { code: dto.code, name: dto.name, type: dto.type },
      });
      return row;
    });
  }

  /** Public lookup for sibling modules (same tx). Throws NOT_FOUND in tenant. */
  async getAccountByCodeInTx(tx: Tx, tenantId: string, code: string) {
    const [row] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code)));
    if (!row) throw new DomainError("NOT_FOUND", `Account ${code} not found`);
    return row;
  }

  async getAccountByIdInTx(tx: Tx, tenantId: string, accountId: string) {
    const [row] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.tenantId, tenantId), eq(accounts.id, accountId)));
    if (!row) throw new DomainError("NOT_FOUND", `Account ${accountId} not found`);
    return row;
  }

  /* ------------------------------------------------ periods */
  async assertPeriodOpen(tx: Tx, tenantId: string, postingDate: string): Promise<void> {
    const [period] = await tx
      .select()
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.tenantId, tenantId),
          lte(fiscalPeriods.startDate, postingDate),
          sql`${fiscalPeriods.endDate} >= ${postingDate}`,
        ),
      );
    if (!period) {
      throw new DomainError("PERIOD_CLOSED", `No fiscal period covers ${postingDate}`);
    }
    if (period.isClosed) {
      throw new DomainError("PERIOD_CLOSED", `Fiscal period ${period.code} is closed`);
    }
  }

  async closePeriod(tenantId: string, actorUserId: string, periodId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .update(fiscalPeriods)
        .set({ isClosed: true })
        .where(and(eq(fiscalPeriods.tenantId, tenantId), eq(fiscalPeriods.id, periodId)))
        .returning();
      if (!row) throw new DomainError("NOT_FOUND", `Fiscal period ${periodId} not found`);
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "accounting.period.closed",
        entityType: "fiscal_period",
        entityId: periodId,
        after: { code: row.code },
      });
      return row;
    });
  }

  async listPeriods(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx.select().from(fiscalPeriods).where(eq(fiscalPeriods.tenantId, tenantId)).orderBy(fiscalPeriods.startDate),
    );
  }

  /* ------------------------------------------------ journals */
  private parseLines(dto: CreateJournalDto): PostLineInput[] {
    return dto.lines.map((l) => ({
      accountId: l.accountId,
      debitMinor: BigInt(l.debitMinor ?? "0"),
      creditMinor: BigInt(l.creditMinor ?? "0"),
      description: l.description ?? "",
    }));
  }

  private validateLineShape(lines: PostLineInput[]): void {
    if (lines.length < 2) {
      throw new DomainError("VALIDATION", "A journal needs at least 2 lines");
    }
    for (const line of lines) {
      if (line.debitMinor < 0n || line.creditMinor < 0n) {
        throw new DomainError("VALIDATION", "Line amounts must be non-negative");
      }
      if ((line.debitMinor > 0n) === (line.creditMinor > 0n)) {
        throw new DomainError("VALIDATION", "Each line needs exactly one of debit/credit > 0");
      }
    }
  }

  private validateLines(lines: PostLineInput[]): void {
    this.validateLineShape(lines);
    let debits = 0n;
    let credits = 0n;
    for (const line of lines) {
      debits += line.debitMinor;
      credits += line.creditMinor;
    }
    if (debits !== credits) {
      throw new DomainError(
        "UNBALANCED_JOURNAL",
        `Journal is unbalanced: debits ${debits} != credits ${credits}`,
      );
    }
  }

  /**
   * Resolve FX. Same-currency journals report in transaction amounts.
   * Foreign journals require fxRate; balance is then enforced on converted
   * reporting amounts (rounding dust resolved here at posting time).
   */
  private async resolveFx(
    tx: Tx,
    tenantId: string,
    currency: string,
    fxRate?: string,
  ): Promise<{ baseCurrency: string; rateScaled: bigint | null }> {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
    const baseCurrency = (tenant?.baseCurrency ?? "USD").toUpperCase();
    const cur = currency.toUpperCase();
    if (cur === baseCurrency) {
      if (fxRate && parseRateScaled(fxRate) !== RATE_SCALE) {
        throw new DomainError("VALIDATION", "fxRate must be 1 for base-currency journals");
      }
      return { baseCurrency, rateScaled: null };
    }
    if (!fxRate) {
      throw new DomainError("VALIDATION", `fxRate is required for ${cur} journals (tenant base ${baseCurrency})`);
    }
    const rateScaled = parseRateScaled(fxRate);
    if (rateScaled <= 0n) throw new DomainError("VALIDATION", "fxRate must be positive");
    return { baseCurrency, rateScaled };
  }

  /** Reporting amounts per line; in FX mode also enforces reporting balance with posting-time rounding resolution. */
  private reportingLines(
    lines: PostLineInput[],
    rateScaled: bigint | null,
  ): Array<{ debitReportingMinor: bigint; creditReportingMinor: bigint }> {
    if (!rateScaled) {
      return lines.map((l) => ({ debitReportingMinor: l.debitMinor, creditReportingMinor: l.creditMinor }));
    }
    let txDebits = 0n;
    let txCredits = 0n;
    for (const l of lines) {
      txDebits += l.debitMinor;
      txCredits += l.creditMinor;
    }
    const txDiff = txDebits - txCredits;
    const tolerance = BigInt(lines.length * 2);
    if (txDiff > tolerance || txDiff < -tolerance) {
      throw new DomainError(
        "UNBALANCED_JOURNAL",
        `Foreign-currency journal is unbalanced beyond rounding dust: debits ${txDebits} != credits ${txCredits}`,
      );
    }
    const rep = lines.map((l) => ({
      debitReportingMinor: divRoundHalfUp(l.debitMinor * rateScaled, RATE_SCALE),
      creditReportingMinor: divRoundHalfUp(l.creditMinor * rateScaled, RATE_SCALE),
    }));
    let diff = rep.reduce((s, r) => s + r.debitReportingMinor, 0n) - rep.reduce((s, r) => s + r.creditReportingMinor, 0n);
    if (diff !== 0n) {
      // Resolve rounding dust on debit lines at posting time (never in reports).
      const sorted = [...rep].sort((a, b) => (a.debitReportingMinor > b.debitReportingMinor ? -1 : 1));
      for (const entry of sorted) {
        if (diff === 0n) break;
        if (diff > 0n) {
          const take = entry.debitReportingMinor < diff ? entry.debitReportingMinor : diff;
          entry.debitReportingMinor -= take;
          diff -= take;
        } else {
          entry.debitReportingMinor -= diff; // diff negative: add |diff|
          diff = 0n;
        }
      }
      if (diff !== 0n) {
        throw new DomainError("UNBALANCED_JOURNAL", "Journal reporting amounts do not balance after FX conversion");
      }
    }
    return rep;
  }

  private async assertAccountsPostable(tx: Tx, tenantId: string, lines: PostLineInput[]): Promise<void> {
    for (const line of lines) {
      const acct = await this.getAccountByIdInTx(tx, tenantId, line.accountId);
      if (!acct.isActive || !acct.isPostable) {
        throw new DomainError("VALIDATION", `Account ${acct.code} is not postable`);
      }
    }
  }

  /** Manual journals are single-currency base only (no fxRate on drafts). */
  private async assertBaseCurrency(tx: Tx, tenantId: string, currency: string): Promise<void> {
    const fx = await this.resolveFx(tx, tenantId, currency);
    if (fx.rateScaled !== null) {
      throw new DomainError("VALIDATION", "Manual journals must be in tenant base currency");
    }
  }

  async createDraftJournal(tenantId: string, actorUserId: string, dto: CreateJournalDto) {
    const lines = this.parseLines(dto);
    return withTenant(this.db, tenantId, async (tx) => {
      await this.assertAccountsPostable(tx, tenantId, lines);
      const [journal] = await tx
        .insert(journalEntries)
        .values({
          tenantId,
          postingDate: dto.postingDate,
          memo: dto.memo ?? "",
          status: "draft",
          createdBy: actorUserId,
        })
        .returning();
      if (!journal) throw new Error("journal insert failed");
      await this.insertLines(tx, tenantId, journal.id, dto.currency, lines);
      return this.loadJournalInTx(tx, tenantId, journal.id);
    });
  }

  private async insertLines(
    tx: Tx,
    tenantId: string,
    journalId: string,
    currency: string,
    lines: PostLineInput[],
    opts?: {
      fxRate: string | null;
      reporting: Array<{ debitReportingMinor: bigint; creditReportingMinor: bigint }>;
    },
  ): Promise<void> {
    for (const [i, line] of lines.entries()) {
      const rep = opts?.reporting[i] ?? { debitReportingMinor: line.debitMinor, creditReportingMinor: line.creditMinor };
      await tx.insert(journalLines).values({
        tenantId,
        journalId,
        accountId: line.accountId,
        debitMinor: line.debitMinor,
        creditMinor: line.creditMinor,
        currency: currency.toUpperCase(),
        fxRate: opts?.fxRate ?? null,
        debitReportingMinor: rep.debitReportingMinor,
        creditReportingMinor: rep.creditReportingMinor,
        description: line.description ?? "",
      });
    }
  }

  async loadJournalInTx(tx: Tx, tenantId: string, journalId: string) {
    const [journal] = await tx
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.id, journalId)));
    if (!journal) throw new DomainError("NOT_FOUND", `Journal ${journalId} not found`);
    const lines = await tx
      .select()
      .from(journalLines)
      .where(eq(journalLines.journalId, journalId));
    return { ...journal, lines };
  }

  async getJournal(tenantId: string, journalId: string) {
    return withTenant(this.db, tenantId, async (tx) => this.loadJournalInTx(tx, tenantId, journalId));
  }

  async listJournals(tenantId: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.tenantId, tenantId))
        .orderBy(desc(journalEntries.createdAt))
        .limit(Math.min(200, Math.max(1, limit))),
    );
  }

  /** Post a draft manual journal. */
  async postJournal(tenantId: string, actorUserId: string, journalId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [journal] = await tx
        .select()
        .from(journalEntries)
        .where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.id, journalId)))
        .for("update");
      if (!journal) throw new DomainError("NOT_FOUND", `Journal ${journalId} not found`);
      if (journal.status !== "draft") {
        throw new DomainError("CONFLICT", `Journal is ${journal.status}, only drafts can be posted`);
      }
      const lines = await tx
        .select()
        .from(journalLines)
        .where(eq(journalLines.journalId, journalId));
      const parsed: PostLineInput[] = lines.map((l) => ({
        accountId: l.accountId,
        debitMinor: l.debitMinor,
        creditMinor: l.creditMinor,
        description: l.description,
      }));
      this.validateLines(parsed);
      await this.assertPeriodOpen(tx, tenantId, journal.postingDate);
      await this.assertAccountsPostable(tx, tenantId, parsed);
      const currency = lines[0]?.currency ?? "USD";
      await this.assertBaseCurrency(tx, tenantId, currency);

      const number = await this.numbering.next(tx, tenantId, "JV");
      const [posted] = await tx
        .update(journalEntries)
        .set({ status: "posted", number, postedBy: actorUserId, postedAt: new Date() })
        .where(eq(journalEntries.id, journalId))
        .returning();
      await this.outbox.emit(tx, {
        tenantId,
        type: "accounting.journal.posted.v1",
        aggregateType: "journal_entry",
        aggregateId: journalId,
        payload: { journalId, number, postingDate: journal.postingDate },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "accounting.journal.posted",
        entityType: "journal_entry",
        entityId: journalId,
        after: { number },
      });
      return posted;
    });
  }

  /**
   * Create + post a journal in the caller's transaction (sibling modules:
   * sales, purchasing). Idempotent per (sourceModule, sourceType, sourceId)
   * via the DB unique index — replay attempts fail with CONFLICT.
   */
  async postInTx(tx: Tx, input: PostInTxInput) {
    this.validateLineShape(input.lines);
    await this.assertPeriodOpen(tx, input.tenantId, input.postingDate);
    await this.assertAccountsPostable(tx, input.tenantId, input.lines);
    const fx = await this.resolveFx(tx, input.tenantId, input.currency, input.fxRate);
    const reporting = this.reportingLines(input.lines, fx.rateScaled);

    const number = await this.numbering.next(tx, input.tenantId, "JV");
    const [journal] = await tx
      .insert(journalEntries)
      .values({
        tenantId: input.tenantId,
        number,
        postingDate: input.postingDate,
        memo: input.memo,
        sourceModule: input.sourceModule ?? null,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        status: "posted",
        createdBy: input.actorUserId,
        postedBy: input.actorUserId,
        postedAt: new Date(),
      })
      .returning()
      .catch(() => {
        throw new DomainError("CONFLICT", "Journal already posted for this source document");
      });
    if (!journal) throw new Error("journal insert failed");
    await this.insertLines(tx, input.tenantId, journal.id, input.currency, input.lines, {
      fxRate: fx.rateScaled ? (input.fxRate ?? null) : null,
      reporting,
    });
    return journal;
  }

  /** Reverse a posted journal inside the caller's tx. Original becomes "reversed". */
  async reverseInTx(
    tx: Tx,
    input: { tenantId: string; actorUserId: string; journalId: string; postingDate: string; memo?: string },
  ) {
    const [original] = await tx
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.tenantId, input.tenantId), eq(journalEntries.id, input.journalId)))
      .for("update");
    if (!original) throw new DomainError("NOT_FOUND", `Journal ${input.journalId} not found`);
    if (original.status !== "posted") {
      throw new DomainError("CONFLICT", `Only posted journals can be reversed (is ${original.status})`);
    }
    await this.assertPeriodOpen(tx, input.tenantId, input.postingDate);
    const lines = await tx.select().from(journalLines).where(eq(journalLines.journalId, original.id));
    const currency = lines[0]?.currency ?? "USD";

    const number = await this.numbering.next(tx, input.tenantId, "JV");
    const [reversal] = await tx
      .insert(journalEntries)
      .values({
        tenantId: input.tenantId,
        number,
        postingDate: input.postingDate,
        memo: input.memo ?? `Reversal of ${original.number ?? original.id}`,
        status: "posted",
        reversesJournalId: original.id,
        createdBy: input.actorUserId,
        postedBy: input.actorUserId,
        postedAt: new Date(),
      })
      .returning();
    if (!reversal) throw new Error("reversal insert failed");
    await this.insertLines(
      tx,
      input.tenantId,
      reversal.id,
      currency,
      lines.map((l) => ({
        accountId: l.accountId,
        debitMinor: l.creditMinor,
        creditMinor: l.debitMinor,
        description: l.description,
      })),
      {
        fxRate: lines[0]?.fxRate ?? null,
        reporting: lines.map((l) => ({
          debitReportingMinor: l.fxRate ? l.creditReportingMinor : l.creditMinor,
          creditReportingMinor: l.fxRate ? l.debitReportingMinor : l.debitMinor,
        })),
      },
    );
    await tx
      .update(journalEntries)
      .set({ status: "reversed", reversedByJournalId: reversal.id })
      .where(eq(journalEntries.id, original.id));
    return reversal;
  }

  async reverseJournal(tenantId: string, actorUserId: string, journalId: string, postingDate: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const reversal = await this.reverseInTx(tx, { tenantId, actorUserId, journalId, postingDate });
      await this.outbox.emit(tx, {
        tenantId,
        type: "accounting.journal.reversed.v1",
        aggregateType: "journal_entry",
        aggregateId: journalId,
        payload: { journalId, reversalJournalId: reversal.id, number: reversal.number },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "accounting.journal.reversed",
        entityType: "journal_entry",
        entityId: journalId,
        after: { reversalJournalId: reversal.id },
      });
      return reversal;
    });
  }

  /* ------------------------------------------------ tax codes */
  async createTaxCode(
    tenantId: string,
    actorUserId: string,
    dto: { code: string; name: string; ratePercent: string; salesAccountCode?: string },
  ) {
    return withTenant(this.db, tenantId, async (tx) => {
      const salesAccountId = dto.salesAccountCode
        ? (await this.getAccountByCodeInTx(tx, tenantId, dto.salesAccountCode)).id
        : null;
      const [row] = await tx
        .insert(taxCodes)
        .values({ tenantId, code: dto.code, name: dto.name, ratePercent: dto.ratePercent, salesAccountId })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Tax code ${dto.code} already exists`);
        });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "accounting.tax_code.created",
        entityType: "tax_code",
        entityId: row?.id ?? dto.code,
        after: { code: dto.code, ratePercent: dto.ratePercent },
      });
      return row;
    });
  }

  async listTaxCodes(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx.select().from(taxCodes).where(eq(taxCodes.tenantId, tenantId)).orderBy(taxCodes.code),
    );
  }

  async setTaxCodeActive(tenantId: string, actorUserId: string, taxCodeId: string, isActive: boolean) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .update(taxCodes)
        .set({ isActive })
        .where(and(eq(taxCodes.tenantId, tenantId), eq(taxCodes.id, taxCodeId)))
        .returning();
      if (!row) throw new DomainError("NOT_FOUND", `Tax code ${taxCodeId} not found`);
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: isActive ? "accounting.tax_code.activated" : "accounting.tax_code.deactivated",
        entityType: "tax_code",
        entityId: taxCodeId,
        after: { isActive },
      });
      return row;
    });
  }

  /** Public lookup for the sales module (same tx). */
  async getTaxCodeInTx(tx: Tx, tenantId: string, taxCodeId: string) {
    const [row] = await tx
      .select()
      .from(taxCodes)
      .where(and(eq(taxCodes.tenantId, tenantId), eq(taxCodes.id, taxCodeId)));
    if (!row) throw new DomainError("NOT_FOUND", `Tax code ${taxCodeId} not found`);
    return row;
  }

  /* ------------------------------------------------ reports */
  private assertDate(value: string, field: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new DomainError("VALIDATION", `${field} must be YYYY-MM-DD`);
    }
  }

  private reportingSum(column: "debit" | "credit") {
    return column === "debit"
      ? sql<string | null>`sum(case when ${journalLines.fxRate} is not null then ${journalLines.debitReportingMinor} else ${journalLines.debitMinor} end)`
      : sql<string | null>`sum(case when ${journalLines.fxRate} is not null then ${journalLines.creditReportingMinor} else ${journalLines.creditMinor} end)`;
  }

  private async accountSums(
    tx: Tx,
    tenantId: string,
    filter: { from?: string; to?: string; asOf?: string },
  ) {
    const journalConds: unknown[] = [sql`je.status in ('posted','reversed')`];
    if (filter.from) journalConds.push(sql`je.posting_date >= ${filter.from}`);
    if (filter.to) journalConds.push(sql`je.posting_date <= ${filter.to}`);
    if (filter.asOf) journalConds.push(sql`je.posting_date <= ${filter.asOf}`);
    return tx
      .select({
        code: accounts.code,
        name: accounts.name,
        type: accounts.type,
        debitMinor: this.reportingSum("debit"),
        creditMinor: this.reportingSum("credit"),
      })
      .from(accounts)
      .leftJoin(
        journalLines,
        and(
          eq(journalLines.accountId, accounts.id),
          sql`exists (select 1 from ${journalEntries} je where je.id = ${journalLines.journalId} and ${sql.join(journalConds.map((c) => c as never), sql` and `)})`,
        ),
      )
      .where(eq(accounts.tenantId, tenantId))
      .groupBy(accounts.id, accounts.code, accounts.name, accounts.type)
      .orderBy(accounts.code);
  }

  async profitAndLoss(tenantId: string, from: string, to: string) {
    this.assertDate(from, "from");
    this.assertDate(to, "to");
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = tenant?.baseCurrency ?? "USD";
      const rows = await this.accountSums(tx, tenantId, { from, to });
      let totalIncome = 0n;
      let totalExpenses = 0n;
      const out = rows
        .filter((r) => r.type === "income" || r.type === "expense")
        .map((r) => {
          const debit = BigInt(r.debitMinor ?? "0");
          const credit = BigInt(r.creditMinor ?? "0");
          const net = r.type === "income" ? credit - debit : debit - credit;
          if (r.type === "income") totalIncome += net;
          else totalExpenses += net;
          return {
            accountCode: r.code,
            accountName: r.name,
            type: r.type,
            amountMinor: net.toString(),
            amount: Money.ofMinor(net, currency).toDecimalString(),
          };
        })
        .filter((r) => r.amountMinor !== "0");
      const netProfit = totalIncome - totalExpenses;
      return {
        from,
        to,
        currency,
        rows: out,
        totalIncomeMinor: totalIncome.toString(),
        totalIncome: Money.ofMinor(totalIncome, currency).toDecimalString(),
        totalExpensesMinor: totalExpenses.toString(),
        totalExpenses: Money.ofMinor(totalExpenses, currency).toDecimalString(),
        netProfitMinor: netProfit.toString(),
        netProfit: Money.ofMinor(netProfit, currency).toDecimalString(),
      };
    });
  }

  async balanceSheet(tenantId: string, asOf: string) {
    this.assertDate(asOf, "asOf");
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = tenant?.baseCurrency ?? "USD";
      const rows = await this.accountSums(tx, tenantId, { asOf });
      let assets = 0n;
      let liabilities = 0n;
      let equity = 0n;
      let incomeNet = 0n;
      let expenseNet = 0n;
      type SectionEntry = { accountCode: string; accountName: string; amountMinor: string; amount: string };
      const assetRows: SectionEntry[] = [];
      const liabilityRows: SectionEntry[] = [];
      const equityRows: SectionEntry[] = [];
      for (const r of rows) {
        const debit = BigInt(r.debitMinor ?? "0");
        const credit = BigInt(r.creditMinor ?? "0");
        let net = 0n;
        if (r.type === "asset") net = debit - credit;
        else if (r.type === "income") {
          incomeNet += credit - debit;
          continue;
        } else if (r.type === "expense") {
          expenseNet += debit - credit;
          continue;
        } else net = credit - debit;
        if (net === 0n) continue;
        const entry = {
          accountCode: r.code,
          accountName: r.name,
          amountMinor: net.toString(),
          amount: Money.ofMinor(net, currency).toDecimalString(),
        };
        if (r.type === "asset") {
          assetRows.push(entry);
          assets += net;
        } else if (r.type === "liability") {
          liabilityRows.push(entry);
          liabilities += net;
        } else {
          equityRows.push(entry);
          equity += net;
        }
      }
      const earnings = incomeNet - expenseNet;
      if (earnings !== 0n) {
        equityRows.push({
          accountCode: "CURRENT-EARNINGS",
          accountName: "Current period earnings",
          amountMinor: earnings.toString(),
          amount: Money.ofMinor(earnings, currency).toDecimalString(),
        });
        equity += earnings;
      }
      return {
        asOf,
        currency,
        sections: { assets: assetRows, liabilities: liabilityRows, equity: equityRows },
        totalAssetsMinor: assets.toString(),
        totalAssets: Money.ofMinor(assets, currency).toDecimalString(),
        totalLiabilitiesMinor: liabilities.toString(),
        totalLiabilities: Money.ofMinor(liabilities, currency).toDecimalString(),
        totalEquityMinor: equity.toString(),
        totalEquity: Money.ofMinor(equity, currency).toDecimalString(),
        balanced: assets === liabilities + equity,
      };
    });
  }

  async generalLedger(
    tenantId: string,
    opts: { accountCode?: string; from?: string; to?: string; limit?: number },
  ) {
    if (opts.from) this.assertDate(opts.from, "from");
    if (opts.to) this.assertDate(opts.to, "to");
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = tenant?.baseCurrency ?? "USD";
      const conds: unknown[] = [
        eq(journalEntries.tenantId, tenantId),
        sql`${journalEntries.status} in ('posted','reversed')`,
      ];
      if (opts.accountCode) conds.push(eq(accounts.code, opts.accountCode));
      if (opts.from) conds.push(sql`${journalEntries.postingDate} >= ${opts.from}`);
      if (opts.to) conds.push(sql`${journalEntries.postingDate} <= ${opts.to}`);
      const rows = await tx
        .select({
          journalId: journalEntries.id,
          journalNumber: journalEntries.number,
          postingDate: journalEntries.postingDate,
          memo: journalEntries.memo,
          accountCode: accounts.code,
          accountName: accounts.name,
          description: journalLines.description,
          debitMinor: journalLines.debitMinor,
          creditMinor: journalLines.creditMinor,
          debitReportingMinor: journalLines.debitReportingMinor,
          creditReportingMinor: journalLines.creditReportingMinor,
          fxRate: journalLines.fxRate,
          lineCurrency: journalLines.currency,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalId))
        .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
        .where(and(...(conds as never[])))
        .orderBy(journalEntries.postingDate, journalEntries.createdAt, journalLines.id)
        .limit(Math.min(1000, Math.max(1, opts.limit ?? 500)));

      let running = 0n;
      const out = rows.map((r) => {
        const debit = r.fxRate ? r.debitReportingMinor : r.debitMinor;
        const credit = r.fxRate ? r.creditReportingMinor : r.creditMinor;
        running += debit - credit;
        return {
          journalId: r.journalId,
          journalNumber: r.journalNumber,
          postingDate: r.postingDate,
          memo: r.memo,
          accountCode: r.accountCode,
          accountName: r.accountName,
          description: r.description,
          currency: r.fxRate ? currency : r.lineCurrency,
          debitMinor: debit.toString(),
          debit: Money.ofMinor(debit, currency).toDecimalString(),
          creditMinor: credit.toString(),
          credit: Money.ofMinor(credit, currency).toDecimalString(),
          runningBalanceMinor: running.toString(),
          runningBalance: Money.ofMinor(running, currency).toDecimalString(),
        };
      });
      return { currency, rows: out };
    });
  }
  async trialBalance(tenantId: string, asOf: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = tenant?.baseCurrency ?? "USD";
      const rows = await tx
        .select({
          accountId: accounts.id,
          code: accounts.code,
          name: accounts.name,
          debitMinor: sql<string | null>`sum(case when ${journalLines.fxRate} is not null then ${journalLines.debitReportingMinor} else ${journalLines.debitMinor} end)`,
          creditMinor: sql<string | null>`sum(case when ${journalLines.fxRate} is not null then ${journalLines.creditReportingMinor} else ${journalLines.creditMinor} end)`,
        })
        .from(accounts)
        .leftJoin(
          journalLines,
          and(
            eq(journalLines.accountId, accounts.id),
            sql`exists (select 1 from ${journalEntries} je where je.id = ${journalLines.journalId} and je.status in ('posted','reversed') and je.posting_date <= ${asOf})`,
          ),
        )
        .where(eq(accounts.tenantId, tenantId))
        .groupBy(accounts.id, accounts.code, accounts.name)
        .orderBy(accounts.code);

      // Net balance per account (docs/specs/ledger.md): a debit-balance account
      // shows in `debit`, a credit-balance account in `credit`. Reversed
      // journals net to zero against their reversals and drop out.
      let totalDebit = 0n;
      let totalCredit = 0n;
      const out = rows
        .map((r) => {
          const grossDebit = BigInt(r.debitMinor ?? "0");
          const grossCredit = BigInt(r.creditMinor ?? "0");
          const net = grossDebit - grossCredit;
          const debitMinor = net > 0n ? net : 0n;
          const creditMinor = net < 0n ? -net : 0n;
          totalDebit += debitMinor;
          totalCredit += creditMinor;
          return {
            accountCode: r.code,
            accountName: r.name,
            debit: Money.ofMinor(debitMinor, currency).toDecimalString(),
            credit: Money.ofMinor(creditMinor, currency).toDecimalString(),
            debitMinor: debitMinor.toString(),
            creditMinor: creditMinor.toString(),
          };
        })
        .filter((r) => r.debitMinor !== "0" || r.creditMinor !== "0");

      return {
        asOf,
        currency,
        rows: out,
        totalDebit: Money.ofMinor(totalDebit, currency).toDecimalString(),
        totalCredit: Money.ofMinor(totalCredit, currency).toDecimalString(),
      };
    });
  }
}
