import { Injectable } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { Money } from "@erp/core";
import { notifications, withTenant, type DbLike } from "@erp/db";
import { and, desc, eq } from "drizzle-orm";
import { OutboxService, type OutboxEventEnvelope } from "../kernel/outbox.service.js";
import { DRIZZLE_DB } from "../kernel/types.js";

/**
 * Real outbox consumer: turns domain events into tenant notifications.
 * Idempotent by (type, aggregateId) — safe under at-least-once redelivery.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    outbox: OutboxService,
  ) {
    outbox.registerHandler("sales.invoice.issued.v1", (e) => this.onInvoiceIssued(e));
    outbox.registerHandler("payments.receipt.recorded.v1", (e) => this.onReceiptRecorded(e));
  }

  private async createIfAbsent(
    event: OutboxEventEnvelope,
    title: string,
    body: string,
  ): Promise<void> {
    await withTenant(this.db, event.tenantId, async (tx) => {
      const [existing] = await tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.tenantId, event.tenantId),
            eq(notifications.type, event.type),
            eq(notifications.aggregateId, event.aggregateId),
          ),
        )
        .limit(1);
      if (existing) return; // redelivery: already notified
      await tx.insert(notifications).values({
        tenantId: event.tenantId,
        type: event.type,
        title,
        body,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        payload: event.payload,
      });
    });
  }

  private async onInvoiceIssued(event: OutboxEventEnvelope): Promise<void> {
    const p = event.payload;
    const total = Money.ofMinor(BigInt(String(p.totalMinor ?? "0")), String(p.currency ?? "USD"));
    await this.createIfAbsent(
      event,
      `Invoice ${String(p.number ?? "")} issued`,
      `Total ${total.toDecimalString()} ${total.currency} for invoice ${String(p.invoiceId ?? event.aggregateId)}`,
    );
  }

  private async onReceiptRecorded(event: OutboxEventEnvelope): Promise<void> {
    const p = event.payload;
    const total = Money.ofMinor(BigInt(String(p.amountMinor ?? "0")), String(p.currency ?? "USD"));
    await this.createIfAbsent(
      event,
      `Receipt recorded from ${String(p.counterpartyName ?? "customer")}`,
      `Received ${total.toDecimalString()} ${total.currency}`,
    );
  }

  async list(tenantId: string, limit = 50) {
    return withTenant(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(notifications)
        .where(eq(notifications.tenantId, tenantId))
        .orderBy(desc(notifications.createdAt))
        .limit(Math.min(200, Math.max(1, limit))),
    );
  }
}
