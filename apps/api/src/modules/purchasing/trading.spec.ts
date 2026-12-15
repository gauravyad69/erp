import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("trading chain: PO -> goods receipt -> sales order -> delivery -> invoice", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;
  let itemId: string;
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
    itemId = items.body[0].id as string;
    const whs = await request(ctx.app.getHttpServer())
      .get("/api/v1/inventory/warehouses")
      .set(authHeaders(token, tenantId));
    warehouseId = whs.body[0].id as string;
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  const http = () => request(ctx.app.getHttpServer());
  const H = () => authHeaders(token, tenantId);

  async function stockQty(): Promise<string> {
    const res = await http().get("/api/v1/inventory/stock").set(H());
    const row = (res.body as Array<{ itemId: string; quantity: string }>).find((r) => r.itemId === itemId);
    return row?.quantity ?? "0";
  }

  it("purchase order lifecycle with partial then full goods receipt", async () => {
    const po = await http()
      .post("/api/v1/purchasing/purchase-orders")
      .set(H())
      .send({
        supplierName: "Supplier Co",
        currency: "USD",
        lines: [{ description: "Widgets", quantity: "10", unitPrice: "5.00", itemId }],
      });
    expect(po.status).toBe(201);
    expect(po.body.number).toMatch(/^PO-/);
    const poId = po.body.id as string;

    // cannot receive a draft
    const early = await http()
      .post(`/api/v1/purchasing/purchase-orders/${poId}/receive`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ warehouseId, lines: [{ orderLineId: "x", quantity: "1" }] });
    expect(early.status).toBe(409);

    const conf = await http().post(`/api/v1/purchasing/purchase-orders/${poId}/confirm`).set(H()).send({});
    expect(conf.status).toBe(201);

    const detail = await http().get(`/api/v1/purchasing/purchase-orders/${poId}`).set(H());
    const lineId = detail.body.lines[0].id as string;

    const r1 = await http()
      .post(`/api/v1/purchasing/purchase-orders/${poId}/receive`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ warehouseId, lines: [{ orderLineId: lineId, quantity: "4" }] });
    expect(r1.status).toBe(201);
    expect(r1.body.number).toMatch(/^DLV-/);
    expect(await stockQty()).toBe("4.0000");

    const over = await http()
      .post(`/api/v1/purchasing/purchase-orders/${poId}/receive`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ warehouseId, lines: [{ orderLineId: lineId, quantity: "7" }] });
    expect(over.status).toBe(400);

    const r2 = await http()
      .post(`/api/v1/purchasing/purchase-orders/${poId}/receive`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ warehouseId, lines: [{ orderLineId: lineId, quantity: "6" }] });
    expect(r2.status).toBe(201);
    expect(await stockQty()).toBe("10.0000");

    const after = await http().get(`/api/v1/purchasing/purchase-orders/${poId}`).set(H());
    expect(after.body.status).toBe("received");
    expect(after.body.lines[0].receivedQuantity).toBe("10.0000");
  });

  it("sales order -> partial delivery -> invoice conversion (COGS on undelivered remainder only)", async () => {
    const order = await http()
      .post("/api/v1/sales/orders")
      .set(H())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [
          { description: "Widget", quantity: "5", unitPrice: "20.00", accountCode: "4000", itemId, warehouseId },
        ],
      });
    expect(order.status).toBe(201);
    const orderId = order.body.id as string;
    const conf = await http().post(`/api/v1/sales/orders/${orderId}/confirm`).set(H()).send({});
    expect(conf.status).toBe(201);

    const detail = await http().get(`/api/v1/sales/orders/${orderId}`).set(H());
    expect(detail.status).toBe(200);
    const lineId = detail.body.lines[0].id as string;

    const del = await http()
      .post(`/api/v1/sales/orders/${orderId}/deliver`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ lines: [{ orderLineId: lineId, warehouseId, quantity: "2" }] });
    expect(del.status).toBe(201);
    expect(await stockQty()).toBe("8.0000"); // 10 - 2 delivered

    const inv = await http()
      .post(`/api/v1/sales/orders/${orderId}/invoice`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(inv.status).toBe(201);
    expect(inv.body.total).toBe("100.00"); // 5 x $20 revenue, full order quantity
    expect(await stockQty()).toBe("5.0000"); // COGS stocked out only undelivered 3

    const tb = await http().get("/api/v1/accounting/trial-balance").set(H());
    const rows = new Map(
      (tb.body.rows as Array<{ accountCode: string; debit: string; credit: string }>).map((r) => [r.accountCode, r]),
    );
    expect(rows.get("5000")?.debit).toBe("15.00"); // 3 x $5.00 weighted avg
    expect(rows.get("1200")?.credit).toBe("15.00");
    expect(rows.get("4000")?.credit).toBe("100.00");

    // second conversion rejected
    const again = await http()
      .post(`/api/v1/sales/orders/${orderId}/invoice`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(again.status).toBe(409);
  });

  it("standalone deliveries move stock without a reference document", async () => {
    const del = await http()
      .post("/api/v1/inventory/deliveries")
      .set(H())
      .send({
        type: "inbound",
        currency: "USD",
        lines: [{ itemId, warehouseId, quantity: "1", unitCostMinor: "500" }],
      });
    expect(del.status).toBe(201);
    expect(await stockQty()).toBe("6.0000");
  });
});
