import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("manufacturing: BOM + work order completion", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;
  let componentItemId: string;
  let finishedItemId: string;
  let warehouseId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
    const login = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    token = login.body.accessToken as string;

    const items = await request(ctx.app.getHttpServer())
      .get("/api/v1/inventory/items")
      .set(authHeaders(token, tenantId));
    componentItemId = items.body[0].id as string;
    const whs = await request(ctx.app.getHttpServer())
      .get("/api/v1/inventory/warehouses")
      .set(authHeaders(token, tenantId));
    warehouseId = whs.body[0].id as string;

    const fg = await request(ctx.app.getHttpServer())
      .post("/api/v1/inventory/items")
      .set(authHeaders(token, tenantId))
      .send({ sku: "WIDGET-FG", name: "Finished Widget" });
    expect(fg.status).toBe(201);
    finishedItemId = fg.body.id as string;
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  const http = () => request(ctx.app.getHttpServer());
  const H = () => authHeaders(token, tenantId);

  async function stockOf(itemId: string): Promise<string> {
    const res = await http().get("/api/v1/inventory/stock").set(H());
    const row = (res.body as Array<{ itemId: string; quantity: string }>).find((r) => r.itemId === itemId);
    return row?.quantity ?? "0";
  }

  it("completes a work order: consume 4 components @ $5, produce 2 finished @ $10 unit cost", async () => {
    const stockIn = await http()
      .post("/api/v1/inventory/stock-moves")
      .set(H())
      .send({ itemId: componentItemId, warehouseId, quantity: "10", unitCostMinor: "500", currency: "USD" });
    expect(stockIn.status).toBe(201);

    const bom = await http()
      .post("/api/v1/mfg/boms")
      .set(H())
      .send({
        code: "BOM-WIDGET",
        finishedItemId,
        outputQuantity: "2",
        lines: [{ componentItemId, quantity: "4", warehouseId }],
      });
    expect(bom.status).toBe(201);

    const wo = await http()
      .post("/api/v1/mfg/work-orders")
      .set(H())
      .send({ bomId: bom.body.id as string, warehouseId });
    expect(wo.status).toBe(201);
    const woId = wo.body.id as string;

    const early = await http()
      .post(`/api/v1/mfg/work-orders/${woId}/complete`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(early.status).toBe(409); // not started

    const start = await http().post(`/api/v1/mfg/work-orders/${woId}/start`).set(H()).send({});
    expect(start.status).toBe(201);

    const done = await http()
      .post(`/api/v1/mfg/work-orders/${woId}/complete`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(done.status).toBe(201);
    expect(done.body.status).toBe("completed");
    expect(done.body.costMinor).toBe("2000"); // 4 x $5.00
    expect(done.body.journalEntryId).toBeTruthy();

    expect(await stockOf(componentItemId)).toBe("6.0000");
    expect(await stockOf(finishedItemId)).toBe("2.0000");

    const valuation = await http().get("/api/v1/inventory/valuation").set(H());
    const fgRow = (valuation.body.rows as Array<{ itemId: string; avgCostMinor: string }>).find(
      (r) => r.itemId === finishedItemId,
    );
    expect(fgRow?.avgCostMinor).toBe("1000"); // $20 total / 2 units

    const again = await http()
      .post(`/api/v1/mfg/work-orders/${woId}/complete`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(again.status).toBe(409);
  });
});
