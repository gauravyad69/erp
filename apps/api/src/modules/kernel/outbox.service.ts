import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { outboxEvents, type DbLike, type Tx } from "@erp/db";
import { DRIZZLE_DB } from "./types.js";

export interface OutboxInput {
  tenantId: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(@Inject(DRIZZLE_DB) private readonly db: DbLike) {}

  /** Write an outbox row inside the caller's transaction (transactional outbox). */
  async emit(tx: Tx, input: OutboxInput): Promise<string> {
    const [row] = await tx
      .insert(outboxEvents)
      .values({
        tenantId: input.tenantId,
        type: input.type,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        payload: input.payload,
      })
      .returning({ id: outboxEvents.id });
    return row?.id ?? "";
  }

  onModuleInit(): void {
    if (process.env.OUTBOX_DISABLED === "1") return;
    this.timer = setInterval(() => {
      void this.dispatchBatch().catch((err: unknown) => {
        const cause = err instanceof Error && "cause" in err ? (err as { cause?: unknown }).cause : undefined;
        const detail =
          cause instanceof Error ? `${cause.message} (code=${(cause as { code?: string }).code ?? "?"})` : "";
        this.logger.error(
          `outbox dispatch failed: ${err instanceof Error ? err.message : String(err)}${detail ? ` cause: ${detail}` : ""}`,
        );
      });
    }, 1000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Relay: publish unprocessed rows (at-least-once) and mark processed.
   * Runs cross-tenant under app.relay='1' (see sql/rls.sql policies).
   * v1 handlers are log-only; consumers must be idempotent by event id.
   */
  async dispatchBatch(limit = 50): Promise<number> {
    const db = this.db as import("@erp/db").Db;
    let processed = 0;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.relay', '1', true)`);
      const rows = await tx
        .select()
        .from(outboxEvents)
        .where(sql`${outboxEvents.processedAt} is null`)
        .orderBy(outboxEvents.occurredAt)
        .limit(limit);
      for (const row of rows) {
        this.logger.log(
          `dispatch ${row.type} id=${row.id} tenant=${row.tenantId} aggregate=${row.aggregateType}:${row.aggregateId}`,
        );
        await tx
          .update(outboxEvents)
          .set({ processedAt: new Date() })
          .where(sql`${outboxEvents.id} = ${row.id}`);
        processed += 1;
      }
    });
    return processed;
  }
}
