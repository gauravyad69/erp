import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money } from "@erp/core";
import {
  bankAccounts,
  journalEntries,
  journalLines,
  statementLines,
  withTenant,
  type DbLike,
  type Tx,
} from "@erp/db";
import { and, eq } from "drizzle-orm";
import { AccountingService } from "../accounting/accounting.service.js";
import { AuditService } from "../kernel/audit.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateBankAccountDto, ImportStatementDto, MatchStatementLineDto } from "./dto.js";

/** Minimal CSV parser: handles quoted fields containing commas. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      pushField();
    } else if (ch === "\n") {
      pushRow();
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) pushRow();
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * Banking public interface. Bank accounts reconcile 1:1 to a GL cash/bank
 * account; statement lines are matched manually to payments or journals
 * whose GL effect on that account equals the statement amount.
 */
@Injectable()
export class BankingService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly accounting: AccountingService,
    private readonly payments: PaymentsService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  private async loadAccountInTx(tx: Tx, tenantId: string, id: string) {
    const [row] = await tx
      .select()
      .from(bankAccounts)
      .where(and(eq(bankAccounts.tenantId, tenantId), eq(bankAccounts.id, id)));
    if (!row) throw new DomainError("NOT_FOUND", `Bank account ${id} not found`);
    return row;
  }

  async createBankAccount(tenantId: string, actorUserId: string, dto: CreateBankAccountDto) {
    const currency = (dto.currency ?? "USD").toUpperCase();
    return withTenant(this.db, tenantId, async (tx) => {
      const gl = await this.accounting.getAccountByCodeInTx(tx, tenantId, dto.glAccountCode ?? "1010");
      const opening = dto.openingBalance ? Money.fromDecimal(dto.openingBalance, currency).minor : 0n;
      const [row] = await tx
        .insert(bankAccounts)
        .values({
          tenantId,
          code: dto.code,
          name: dto.name,
          glAccountId: gl.id,
          currency,
          openingBalanceMinor: opening,
        })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Bank account code ${dto.code} already exists`);
        });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "banking.account.created",
        entityType: "bank_account",
        entityId: row?.id ?? dto.code,
        after: { code: dto.code, glAccountCode: gl.code, currency },
      });
      return row ? { ...row, openingBalanceMinor: row.openingBalanceMinor.toString() } : row;
    });
  }

  async listBankAccounts(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx.select().from(bankAccounts).where(eq(bankAccounts.tenantId, tenantId)).orderBy(bankAccounts.code);
      return rows.map((r) => ({ ...r, openingBalanceMinor: r.openingBalanceMinor.toString() }));
    });
  }

  async importStatement(tenantId: string, actorUserId: string, bankAccountId: string, dto: ImportStatementDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const bank = await this.loadAccountInTx(tx, tenantId, bankAccountId);
      const rows = parseCsv(dto.csv);
      if (rows.length === 0) throw new DomainError("VALIDATION", "CSV has no rows");
      const header = rows[0]!.map((c) => c.trim().toLowerCase());
      const hasHeader = header[0] === "date" && header.includes("amount");
      const dataRows = hasHeader ? rows.slice(1) : rows;
      const inserted = [];
      for (const [idx, cols] of dataRows.entries()) {
        const [dateRaw, descriptionRaw, amountRaw, referenceRaw] = cols;
        if (!dateRaw || !amountRaw) {
          throw new DomainError("VALIDATION", `CSV row ${idx + 1}: date and amount are required`);
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw.trim())) {
          throw new DomainError("VALIDATION", `CSV row ${idx + 1}: date must be YYYY-MM-DD`);
        }
        let amountMinor: bigint;
        try {
          amountMinor = Money.fromDecimal(amountRaw.trim(), bank.currency).minor;
        } catch {
          throw new DomainError("VALIDATION", `CSV row ${idx + 1}: invalid amount ${amountRaw}`);
        }
        if (amountMinor === 0n) throw new DomainError("VALIDATION", `CSV row ${idx + 1}: amount must be non-zero`);
        const [line] = await tx
          .insert(statementLines)
          .values({
            tenantId,
            bankAccountId,
            txnDate: dateRaw.trim(),
            description: (descriptionRaw ?? "").trim(),
            amountMinor,
            reference: referenceRaw?.trim() ? referenceRaw.trim() : null,
          })
          .returning();
        if (line) inserted.push(line);
      }
      await this.outbox.emit(tx, {
        tenantId,
        type: "banking.statement.imported.v1",
        aggregateType: "bank_account",
        aggregateId: bankAccountId,
        payload: { bankAccountId, imported: inserted.length },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "banking.statement.imported",
        entityType: "bank_account",
        entityId: bankAccountId,
        after: { imported: inserted.length },
      });
      return { imported: inserted.length, lines: inserted.map((l) => ({ ...l, amountMinor: l.amountMinor.toString() })) };
    });
  }

  async listStatementLines(tenantId: string, bankAccountId: string, unmatchedOnly: boolean) {
    return withTenant(this.db, tenantId, async (tx) => {
      await this.loadAccountInTx(tx, tenantId, bankAccountId);
      const rows = await tx
        .select()
        .from(statementLines)
        .where(eq(statementLines.bankAccountId, bankAccountId))
        .orderBy(statementLines.txnDate);
      return rows
        .filter((r) => !unmatchedOnly || (!r.matchedPaymentId && !r.matchedJournalId))
        .map((r) => ({ ...r, amountMinor: r.amountMinor.toString() }));
    });
  }

  async matchStatementLine(tenantId: string, actorUserId: string, lineId: string, dto: MatchStatementLineDto) {
    if (!dto.paymentId === !dto.journalId) {
      // exactly one of paymentId/journalId required
      if (!dto.paymentId && !dto.journalId) throw new DomainError("VALIDATION", "paymentId or journalId is required");
      if (dto.paymentId && dto.journalId) throw new DomainError("VALIDATION", "Provide either paymentId or journalId, not both");
    }
    return withTenant(this.db, tenantId, async (tx) => {
      const [line] = await tx
        .select()
        .from(statementLines)
        .where(and(eq(statementLines.tenantId, tenantId), eq(statementLines.id, lineId)))
        .for("update");
      if (!line) throw new DomainError("NOT_FOUND", `Statement line ${lineId} not found`);
      if (line.matchedPaymentId || line.matchedJournalId) {
        throw new DomainError("CONFLICT", "Statement line is already matched");
      }
      const bank = await this.loadAccountInTx(tx, tenantId, line.bankAccountId);
      const absAmount = line.amountMinor < 0n ? -line.amountMinor : line.amountMinor;

      if (dto.paymentId) {
        const payment = await this.payments.getPaymentInTx(tx, tenantId, dto.paymentId);
        if (payment.status !== "posted") throw new DomainError("CONFLICT", "Payment is not posted");
        if (payment.accountId !== bank.glAccountId) {
          throw new DomainError("VALIDATION", "Payment does not use this bank account's GL account");
        }
        if (payment.currency !== bank.currency) {
          throw new DomainError("VALIDATION", "Payment currency does not match bank account currency");
        }
        if (payment.amountMinor !== absAmount) {
          throw new DomainError("VALIDATION", `Payment amount ${payment.amountMinor} does not equal statement amount ${absAmount}`);
        }
      } else if (dto.journalId) {
        const [journal] = await tx
          .select()
          .from(journalEntries)
          .where(and(eq(journalEntries.tenantId, tenantId), eq(journalEntries.id, dto.journalId)));
        if (!journal) throw new DomainError("NOT_FOUND", `Journal ${dto.journalId} not found`);
        const jlines = await tx.select().from(journalLines).where(eq(journalLines.journalId, dto.journalId));
        let net = 0n;
        for (const jl of jlines) {
          if (jl.accountId !== bank.glAccountId) continue;
          const debit = jl.fxRate ? jl.debitReportingMinor : jl.debitMinor;
          const credit = jl.fxRate ? jl.creditReportingMinor : jl.creditMinor;
          net += debit - credit;
        }
        const absNet = net < 0n ? -net : net;
        if (absNet !== absAmount) {
          throw new DomainError("VALIDATION", `Journal net effect ${absNet} on the GL account does not equal statement amount ${absAmount}`);
        }
      }

      const [updated] = await tx
        .update(statementLines)
        .set({
          matchedPaymentId: dto.paymentId ?? null,
          matchedJournalId: dto.journalId ?? null,
          matchedAt: new Date(),
        })
        .where(eq(statementLines.id, lineId))
        .returning();
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "banking.statement.matched",
        entityType: "statement_line",
        entityId: lineId,
        after: { paymentId: dto.paymentId ?? null, journalId: dto.journalId ?? null },
      });
      return updated ? { ...updated, amountMinor: updated.amountMinor.toString() } : updated;
    });
  }

  async unmatchStatementLine(tenantId: string, actorUserId: string, lineId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [line] = await tx
        .select()
        .from(statementLines)
        .where(and(eq(statementLines.tenantId, tenantId), eq(statementLines.id, lineId)))
        .for("update");
      if (!line) throw new DomainError("NOT_FOUND", `Statement line ${lineId} not found`);
      const [updated] = await tx
        .update(statementLines)
        .set({ matchedPaymentId: null, matchedJournalId: null, matchedAt: null })
        .where(eq(statementLines.id, lineId))
        .returning();
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "banking.statement.unmatched",
        entityType: "statement_line",
        entityId: lineId,
        before: { paymentId: line.matchedPaymentId, journalId: line.matchedJournalId },
      });
      return updated ? { ...updated, amountMinor: updated.amountMinor.toString() } : updated;
    });
  }
}
