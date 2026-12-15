import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { outboxEvents, withTenant } from "@erp/db";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";
import { OutboxService } from "./outbox.service.js";
import { NotificationsService } from "../platform/notifications.service.js";

describe("outbox consumers: retry/backoff/dead-letter + notifications", () => {
  let ctx: TestApp;
  let outbox: OutboxService;
  let notifications: NotificationsService;
  let tenantId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
    outbox = ctx.app.get(OutboxService);
    notifications = ctx.app.get(NotificationsService);
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  async function forceDue(eventId: string): Promise<void> {
    await withTenant(ctx.db, tenantId, async (tx) => {
      await tx
        .update(outboxEvents)
        .set({ nextAttemptAt: new Date(Date.now() - 1000) })
        .where(eq(outboxEvents.id, eventId));
    });
  }

  async function loadEvent(eventId: string) {
    return withTenant(ctx.db, tenantId, async (tx) => {
      const [row] = await tx.select().from(outboxEvents).where(eq(outboxEvents.id, eventId));
      return row;
    });
  }

  it("retries failing handlers with backoff and dead-letters after 5 attempts", async () => {
    outbox.registerHandler("test.always-fails.v1", async () => {
      throw new Error("boom");
    });
    const eventId = await withTenant(ctx.db, tenantId, async (tx) =>
      outbox.emit(tx, {
        tenantId,
        type: "test.always-fails.v1",
        aggregateType: "test",
        aggregateId: randomUUID(),
        payload: {},
      }),
    );

    for (let attempt = 1; attempt <= 5; attempt++) {
      await forceDue(eventId);
      await outbox.dispatchBatch();
      const row = await loadEvent(eventId);
      expect(row?.attempts).toBe(attempt);
      if (attempt < 5) {
        expect(row?.processedAt).toBeNull();
        expect(row?.nextAttemptAt).toBeTruthy();
        expect(row?.lastError).toContain("boom");
      } else {
        expect(row?.processedAt).toBeTruthy();
        expect(row?.deadLetteredAt).toBeTruthy();
      }
    }
  });

  it("marks successful deliveries processed exactly once", async () => {
    let calls = 0;
    outbox.registerHandler("test.ok.v1", async () => {
      calls += 1;
    });
    const eventId = await withTenant(ctx.db, tenantId, async (tx) =>
      outbox.emit(tx, {
        tenantId,
        type: "test.ok.v1",
        aggregateType: "test",
        aggregateId: randomUUID(),
        payload: {},
      }),
    );
    await outbox.dispatchBatch();
    await outbox.dispatchBatch();
    expect(calls).toBe(1);
    expect((await loadEvent(eventId))?.processedAt).toBeTruthy();
  });

  it("notifications consumer turns invoice-issued events into notifications (idempotent)", async () => {
    const http = () => request(ctx.app.getHttpServer());
    const login = await http()
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    const token = login.body.accessToken as string;

    const inv = await http()
      .post("/api/v1/sales/invoices")
      .set(authHeaders(token, tenantId))
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [{ description: "Widgets", quantity: "1", unitPrice: "42.00", accountCode: "4000" }],
      });
    expect(inv.status).toBe(201);

    await outbox.dispatchBatch();
    const list = await notifications.list(tenantId);
    const mine = list.filter((n) => n.aggregateId === (inv.body.id as string));
    expect(mine).toHaveLength(1);
    expect(mine[0]?.type).toBe("sales.invoice.issued.v1");

    // Simulate redelivery: unmark the event and dispatch again -> dedupe holds.
    const [evt] = await withTenant(ctx.db, tenantId, async (tx) =>
      tx.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, inv.body.id as string)),
    );
    await withTenant(ctx.db, tenantId, async (tx) => {
      await tx.update(outboxEvents).set({ processedAt: null }).where(eq(outboxEvents.id, evt!.id));
    });
    await outbox.dispatchBatch();
    expect((await notifications.list(tenantId)).filter((n) => n.aggregateId === (inv.body.id as string))).toHaveLength(1);

    // HTTP surface
    const res = await http().get("/api/v1/notifications").set(authHeaders(token, tenantId));
    expect(res.status).toBe(200);
    expect((res.body as Array<{ aggregateId: string }>).some((n) => n.aggregateId === inv.body.id)).toBe(true);
  });
});
