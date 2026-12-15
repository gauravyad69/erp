import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money } from "@erp/core";
import {
  accounts,
  fiscalPeriods,
  journalEntries,
  journalLines,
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
  memo: string;
  sourceModule?: string;
  sourceType?: string;
  sourceId?: string;
  lines: PostLineInput[];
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

  private validateLines(lines: PostLineInput[]): void {
    if (lines.length < 2) {
      throw new DomainError("VALIDATION", "A journal needs at least 2 lines");
    }
    let debits = 0n;
    let credits = 0n;
    for (const line of lines) {
      if (line.debitMinor < 0n || line.creditMinor < 0n) {
        throw new DomainError("VALIDATION", "Line amounts must be non-negative");
      }
      if ((line.debitMinor > 0n) === (line.creditMinor > 0n)) {
        throw new DomainError("VALIDATION", "Each line needs exactly one of debit/credit > 0");
      }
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

  private async assertAccountsPostable(tx: Tx, tenantId: string, lines: PostLineInput[]): Promise<void> {
    for (const line of lines) {
      const acct = await this.getAccountByIdInTx(tx, tenantId, line.accountId);
      if (!acct.isActive || !acct.isPostable) {
        throw new DomainError("VALIDATION", `Account ${acct.code} is not postable`);
      }
    }
  }

  private async assertBaseCurrency(tx: Tx, tenantId: string, currency: string): Promise<void> {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
    if (tenant && tenant.baseCurrency !== currency.toUpperCase()) {
      throw new DomainError(
        "VALIDATION",
        `Journals post in tenant base currency ${tenant.baseCurrency} (FX not supported yet); got ${currency}`,
      );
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
  ): Promise<void> {
    for (const line of lines) {
      await tx.insert(journalLines).values({
        tenantId,
        journalId,
        accountId: line.accountId,
        debitMinor: line.debitMinor,
        creditMinor: line.creditMinor,
        currency: currency.toUpperCase(),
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
    this.validateLines(input.lines);
    await this.assertPeriodOpen(tx, input.tenantId, input.postingDate);
    await this.assertAccountsPostable(tx, input.tenantId, input.lines);
    await this.assertBaseCurrency(tx, input.tenantId, input.currency);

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
    await this.insertLines(tx, input.tenantId, journal.id, input.currency, input.lines);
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

  /* ------------------------------------------------ reports */
  async trialBalance(tenantId: string, asOf: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = tenant?.baseCurrency ?? "USD";
      const rows = await tx
        .select({
          accountId: accounts.id,
          code: accounts.code,
          name: accounts.name,
          debitMinor: sql<string | null>`sum(${journalLines.debitMinor})`,
          creditMinor: sql<string | null>`sum(${journalLines.creditMinor})`,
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
