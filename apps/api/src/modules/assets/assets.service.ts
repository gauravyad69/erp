import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { DomainError, Money } from "@erp/core";
import { assets, tenants, withTenant, type DbLike, type Tx } from "@erp/db";
import { and, desc, eq } from "drizzle-orm";
import { AccountingService } from "../accounting/accounting.service.js";
import { AuditService } from "../kernel/audit.service.js";
import { OutboxService } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";
import type { CreateAssetDto } from "./dto.js";

function divRoundHalfUp(num: bigint, den: bigint): bigint {
  const q = num / den;
  const r = num % den;
  return r * 2n >= den ? q + 1n : q;
}

/** Whole elapsed months from acquisition (exclusive of partial final month). */
function elapsedMonths(acquisitionDate: string, throughDate: string): number {
  const [ay, am, ad] = acquisitionDate.split("-").map(Number);
  const [ty, tm, td] = throughDate.split("-").map(Number);
  let months = ((ty ?? 0) - (ay ?? 0)) * 12 + ((tm ?? 1) - (am ?? 1));
  if ((td ?? 1) < (ad ?? 1)) months -= 1;
  return Math.max(0, months);
}

/**
 * Fixed assets: register at cost (in tenant base currency), depreciate
 * straight-line monthly to salvage value. Depreciation posts
 * Dr depreciation expense / Cr accumulated depreciation via accounting.
 */
@Injectable()
export class AssetsService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly accounting: AccountingService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  private async loadInTx(tx: Tx, tenantId: string, id: string) {
    const [row] = await tx.select().from(assets).where(and(eq(assets.tenantId, tenantId), eq(assets.id, id)));
    if (!row) throw new DomainError("NOT_FOUND", `Asset ${id} not found`);
    return row;
  }

  private toView(row: typeof assets.$inferSelect, currency: string) {
    return {
      ...row,
      costMinor: row.costMinor.toString(),
      salvageMinor: row.salvageMinor.toString(),
      depreciatedMinor: row.depreciatedMinor.toString(),
      bookValueMinor: (row.costMinor - row.depreciatedMinor).toString(),
      bookValue: Money.ofMinor(row.costMinor - row.depreciatedMinor, currency).toDecimalString(),
    };
  }

  async createAsset(tenantId: string, actorUserId: string, dto: CreateAssetDto) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = (tenant?.baseCurrency ?? "USD").toUpperCase();
      const costMinor = BigInt(dto.costMinor);
      const salvageMinor = BigInt(dto.salvageMinor ?? "0");
      if (costMinor <= 0n) throw new DomainError("VALIDATION", "costMinor must be positive");
      if (salvageMinor > costMinor) throw new DomainError("VALIDATION", "salvageMinor cannot exceed cost");

      const assetAccount = await this.accounting.getAccountByCodeInTx(tx, tenantId, dto.assetAccountCode ?? "1500");
      const accumulatedAccount = await this.accounting.getAccountByCodeInTx(tx, tenantId, dto.accumulatedAccountCode ?? "1510");
      const depreciationAccount = await this.accounting.getAccountByCodeInTx(tx, tenantId, dto.depreciationAccountCode ?? "5100");

      const [row] = await tx
        .insert(assets)
        .values({
          tenantId,
          code: dto.code,
          name: dto.name,
          assetAccountId: assetAccount.id,
          accumulatedAccountId: accumulatedAccount.id,
          depreciationAccountId: depreciationAccount.id,
          costMinor,
          salvageMinor,
          usefulLifeMonths: dto.usefulLifeMonths,
          acquisitionDate: dto.acquisitionDate,
          currency,
          status: "active",
        })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Asset code ${dto.code} already exists`);
        });
      if (!row) throw new Error("asset insert failed");

      let capitalizationJournalId: string | null = null;
      if (dto.capitalize) {
        const creditAccount = await this.accounting.getAccountByCodeInTx(tx, tenantId, dto.capitalize.creditAccountCode);
        const journal = await this.accounting.postInTx(tx, {
          tenantId,
          actorUserId,
          postingDate: dto.capitalize.postingDate ?? new Date().toISOString().slice(0, 10),
          currency,
          memo: `Capitalize asset ${dto.code}`,
          sourceModule: "assets",
          sourceType: "asset_capitalization",
          sourceId: row.id,
          lines: [
            { accountId: assetAccount.id, debitMinor: costMinor, creditMinor: 0n, description: `Asset ${dto.code}` },
            { accountId: creditAccount.id, debitMinor: 0n, creditMinor: costMinor, description: `Acquisition of ${dto.code}` },
          ],
        });
        capitalizationJournalId = journal.id;
        await tx.update(assets).set({ capitalizationJournalId }).where(eq(assets.id, row.id));
      }

      await this.outbox.emit(tx, {
        tenantId,
        type: "assets.asset.created.v1",
        aggregateType: "asset",
        aggregateId: row.id,
        payload: { assetId: row.id, code: dto.code, costMinor: costMinor.toString(), currency },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "assets.asset.created",
        entityType: "asset",
        entityId: row.id,
        after: { code: dto.code, costMinor: costMinor.toString(), usefulLifeMonths: dto.usefulLifeMonths },
      });
      return this.toView({ ...row, capitalizationJournalId }, currency);
    });
  }

  async listAssets(tenantId: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const currency = (tenant?.baseCurrency ?? "USD").toUpperCase();
      const rows = await tx.select().from(assets).where(eq(assets.tenantId, tenantId)).orderBy(desc(assets.createdAt));
      return rows.map((r) => this.toView(r, currency));
    });
  }

  async getAsset(tenantId: string, id: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const row = await this.loadInTx(tx, tenantId, id);
      return this.toView(row, row.currency);
    });
  }

  async depreciate(tenantId: string, actorUserId: string, id: string, postingDate: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const [asset] = await tx
        .select()
        .from(assets)
        .where(and(eq(assets.tenantId, tenantId), eq(assets.id, id)))
        .for("update");
      if (!asset) throw new DomainError("NOT_FOUND", `Asset ${id} not found`);
      if (asset.status !== "active") {
        throw new DomainError("CONFLICT", `Asset is ${asset.status}; cannot depreciate`);
      }
      if (postingDate < asset.acquisitionDate) {
        throw new DomainError("VALIDATION", "postingDate is before acquisitionDate");
      }
      const elapsed = Math.min(elapsedMonths(asset.acquisitionDate, postingDate), asset.usefulLifeMonths);
      const depreciable = asset.costMinor - asset.salvageMinor;
      const target = divRoundHalfUp(depreciable * BigInt(elapsed), BigInt(asset.usefulLifeMonths));
      const amount = target - asset.depreciatedMinor;
      if (amount <= 0n) {
        throw new DomainError("CONFLICT", "Nothing to depreciate through postingDate");
      }
      const journal = await this.accounting.postInTx(tx, {
        tenantId,
        actorUserId,
        postingDate,
        currency: asset.currency,
        memo: `Depreciation ${asset.code} through ${postingDate}`,
        sourceModule: "assets",
        // One depreciation journal per asset per month: encode YYYY-MM in the
        // source type so the (module,type,source) unique index allows
        // recurring postings while still deduping same-month replays.
        sourceType: `asset_depreciation_${postingDate.slice(0, 7)}`,
        sourceId: asset.id,
        lines: [
          { accountId: asset.depreciationAccountId, debitMinor: amount, creditMinor: 0n, description: `Depreciation ${asset.code}` },
          { accountId: asset.accumulatedAccountId, debitMinor: 0n, creditMinor: amount, description: `Accumulated depreciation ${asset.code}` },
        ],
      });
      const [updated] = await tx
        .update(assets)
        .set({ depreciatedMinor: asset.depreciatedMinor + amount })
        .where(eq(assets.id, id))
        .returning();
      await this.outbox.emit(tx, {
        tenantId,
        type: "assets.depreciation.posted.v1",
        aggregateType: "asset",
        aggregateId: id,
        payload: {
          assetId: id,
          code: asset.code,
          amountMinor: amount.toString(),
          currency: asset.currency,
          journalEntryId: journal.id,
          postingDate,
        },
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "assets.depreciation.posted",
        entityType: "asset",
        entityId: id,
        after: { amountMinor: amount.toString(), journalId: journal.id },
      });
      return this.toView(updated ?? asset, asset.currency);
    });
  }

  async dispose(tenantId: string, actorUserId: string, id: string) {
    return withTenant(this.db, tenantId, async (tx) => {
      const asset = await this.loadInTx(tx, tenantId, id);
      const [updated] = await tx.update(assets).set({ status: "disposed" }).where(eq(assets.id, id)).returning();
      await this.audit.record(tx, {
        tenantId,
        actorUserId,
        action: "assets.asset.disposed",
        entityType: "asset",
        entityId: id,
        before: { status: asset.status },
        after: { status: "disposed" },
      });
      return updated ? this.toView(updated, updated.currency) : updated;
    });
  }
}
