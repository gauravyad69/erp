import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("COGS on invoice issue (weighted-average cost)", () => {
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

  async function stockIn(quantity: string, unitCostMinor: string): Promise<void> {
    const res = await http()
      .post("/api/v1/inventory/stock-moves")
      .set(H())
      .send({ itemId, warehouseId, quantity, unitCostMinor, currency: "USD" });
    expect(res.status).toBe(201);
  }

  async function stockQty(): Promise<string> {
    const res = await http().get("/api/v1/inventory/stock").set(H());
    expect(res.status).toBe(200);
    return (res.body[0]?.quantity as string) ?? "0";
  }

  async function tbRows(): Promise<Map<string, { debit: string; credit: string }>> {
    const res = await http().get("/api/v1/accounting/trial-balance").set(H());
    expect(res.status).toBe(200);
    return new Map(
      (res.body.rows as Array<{ accountCode: string; debit: string; credit: string }>).map((r) => [
        r.accountCode,
        r,
      ]),
    );
  }

  async function makeItemInvoice(quantity: string, unitPrice: string): Promise<string> {
    const res = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [
          {
            description: "Widget",
            quantity,
            unitPrice,
            accountCode: "4000",
            itemId,
            warehouseId,
          },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("posted");
    return res.body.id as string;
  }

  it("stocks in at $5.00, issues invoice for 3: COGS Dr 15.00 / Inventory Cr 15.00, stock 10 -> 7", async () => {
    await stockIn("10", "500");
    const invoiceId = await makeItemInvoice("3", "20.00");

    expect(await stockQty()).toBe("7.0000");
    const rows = await tbRows();
    expect(rows.get("5000")?.debit).toBe("15.00"); // COGS
    expect(rows.get("1200")?.credit).toBe("15.00"); // Inventory relieved
    expect(rows.get("4000")?.credit).toBe("60.00"); // Revenue
    expect(rows.get("1100")?.debit).toBe("60.00"); // AR

    // Voiding restocks and reverses COGS.
    const voidRes = await http()
      .post(`/api/v1/sales/invoices/${invoiceId}/void`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(voidRes.status).toBe(201);
    expect(await stockQty()).toBe("10.0000");
    const after = await tbRows();
    expect(after.get("5000")).toBeUndefined();
    expect(after.get("1200")).toBeUndefined();
    expect(after.get("4000")).toBeUndefined();
  });

  it("weighted average updates on stock-in at a different cost", async () => {
    // On hand 10 @ avg 5.00; add 10 @ 7.00 -> avg = (10*500 + 10*700)/20 = 600 ($6.00)
    await stockIn("10", "700");
    await makeItemInvoice("2", "20.00");
    expect(await stockQty()).toBe("18.0000");
    const rows = await tbRows();
    expect(rows.get("5000")?.debit).toBe("12.00"); // 2 x 6.00
    expect(rows.get("1200")?.credit).toBe("12.00");
  });

  it("invoice without item lines posts no COGS", async () => {
    const before = await tbRows();
    const res = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [{ description: "Service", quantity: "1", unitPrice: "9.99", accountCode: "4900" }],
      });
    expect(res.status).toBe(201);
    const after = await tbRows();
    expect(after.get("4900")?.credit).toBe("9.99");
    expect(after.get("5000")?.debit).toBe(before.get("5000")?.debit);
    expect(await stockQty()).toBe("18.0000");
  });
});
