import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { outboxEvents, type DbLike, type Tx } from "@erp/db";
import { DRIZZLE_DB } from "./types.js";

export interface OutboxInput {
  tenantId: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

export interface OutboxEventEnvelope {
  id: string;
  tenantId: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
}

export type OutboxHandler = (event: OutboxEventEnvelope) => Promise<void>;

const MAX_ATTEMPTS = 5;

/**
 * Transactional outbox (see docs/adr/0004-outbox-events.md).
 * Relay delivery is at-least-once: handlers are registered per event type,
 * failures retry with exponential backoff (2^attempts seconds), and after
 * MAX_ATTEMPTS the event is dead-lettered (processed_at + dead_lettered_at
 * set) so poison events cannot block the queue. Unknown event types are
 * skipped (left pending) until a handler registers.
 * Consumers MUST be idempotent by event id.
 */
@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly handlers = new Map<string, OutboxHandler>();

  constructor(@Inject(DRIZZLE_DB) private readonly db: DbLike) {}

  registerHandler(type: string, handler: OutboxHandler): void {
    this.handlers.set(type, handler);
  }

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

  private backoffSeconds(attempts: number): number {
    return Math.min(3600, 2 ** attempts);
  }

  /**
   * One relay pass: read due events under app.relay='1', run handlers
   * (each in its own tenant transaction), then mark outcomes.
   * Returns the number of events successfully processed.
   */
  async dispatchBatch(limit = 50): Promise<number> {
    const db = this.db as import("@erp/db").Db;
    const now = new Date();
    const due = await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.relay', '1', true)`);
      return tx
        .select()
        .from(outboxEvents)
        .where(
          and(
            isNull(outboxEvents.processedAt),
            or(isNull(outboxEvents.nextAttemptAt), lte(outboxEvents.nextAttemptAt, now)),
          ),
        )
        .orderBy(asc(outboxEvents.occurredAt))
        .limit(limit);
    });

    let processed = 0;
    for (const row of due) {
      const handler = this.handlers.get(row.type);
      if (!handler) continue; // unknown type: leave pending for a future handler
      const envelope: OutboxEventEnvelope = {
        id: row.id,
        tenantId: row.tenantId,
        type: row.type,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        payload: row.payload as Record<string, unknown>,
        occurredAt: row.occurredAt,
      };
      try {
        await handler(envelope);
        await this.markProcessed(row.id, now);
        processed += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const attempts = row.attempts + 1;
        this.logger.error(
          `outbox handler failed event=${row.id} type=${row.type} attempt=${attempts}: ${message}`,
        );
        await this.markFailure(row.id, attempts, message, now);
      }
    }
    return processed;
  }

  private async markProcessed(id: string, now: Date): Promise<void> {
    const db = this.db as import("@erp/db").Db;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.relay', '1', true)`);
      await tx
        .update(outboxEvents)
        .set({ processedAt: now, lastError: null })
        .where(eq(outboxEvents.id, id));
    });
  }

  private async markFailure(id: string, attempts: number, message: string, now: Date): Promise<void> {
    const db = this.db as import("@erp/db").Db;
    const dead = attempts >= MAX_ATTEMPTS;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.relay', '1', true)`);
      await tx
        .update(outboxEvents)
        .set({
          attempts,
          lastError: message.slice(0, 1000),
          ...(dead
            ? { processedAt: now, deadLetteredAt: now, nextAttemptAt: null }
            : { nextAttemptAt: new Date(now.getTime() + this.backoffSeconds(attempts) * 1000) }),
        })
        .where(eq(outboxEvents.id, id));
    });
    if (dead) {
      this.logger.error(`outbox event dead-lettered id=${id} after ${attempts} attempts: ${message}`);
    }
  }
}
