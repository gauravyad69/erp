import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("sales tax + FX", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
    const login = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    token = login.body.accessToken as string;
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  const http = () => request(ctx.app.getHttpServer());
  const H = () => authHeaders(token, tenantId);

  async function tbMap(): Promise<Map<string, { debit: string; credit: string }>> {
    const res = await http().get("/api/v1/accounting/trial-balance").set(H());
    expect(res.status).toBe(200);
    return new Map(
      (res.body.rows as Array<{ accountCode: string; debit: string; credit: string }>).map((r) => [
        r.accountCode,
        r,
      ]),
    );
  }

  it("FX invoice: EUR 100 @ 1.20 -> trial balance in USD 120 (reporting amounts)", async () => {
    const res = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Euro Customer",
        currency: "EUR",
        fxRate: "1.20",
        lines: [{ description: "Widgets", quantity: "1", unitPrice: "100.00", accountCode: "4000" }],
      });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe("100.00"); // transaction currency
    expect(res.body.currency).toBe("EUR");

    const rows = await tbMap();
    expect(rows.get("1100")?.debit).toBe("120.00");
    expect(rows.get("4000")?.credit).toBe("120.00");
  });

  it("foreign invoice without fxRate is rejected", async () => {
    const res = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Euro Customer",
        currency: "EUR",
        lines: [{ description: "Widgets", quantity: "1", unitPrice: "10.00", accountCode: "4000" }],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("fxRate is required");
  });

  it("tax invoice: 10% output tax (total gross, tax payable credited)", async () => {
    const res = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [
          { description: "Taxable", quantity: "1", unitPrice: "100.00", accountCode: "4000", taxRatePercent: "10" },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.netTotal).toBe("100.00");
    expect(res.body.taxTotal).toBe("10.00");
    expect(res.body.total).toBe("110.00");

    const rows = await tbMap();
    // cumulative: FX invoice above (120) + this one
    expect(rows.get("1100")?.debit).toBe("230.00");
    expect(rows.get("4000")?.credit).toBe("220.00");
    expect(rows.get("2100")?.credit).toBe("10.00");
  });

  it("FX receipt: EUR 50 @ 1.20 settles reporting USD 60 (Dr Cash reporting)", async () => {
    const invoices = await http().get("/api/v1/sales/invoices").set(H());
    const fxInvoice = (invoices.body as Array<{ currency: string; id: string; status: string }>).find(
      (i) => i.currency === "EUR",
    );
    expect(fxInvoice).toBeTruthy();

    const pay = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        direction: "receipt",
        amount: "50.00",
        currency: "EUR",
        fxRate: "1.20",
        allocations: [{ invoiceId: fxInvoice!.id, amount: "50.00" }],
      });
    expect(pay.status).toBe(201);

    const rows = await tbMap();
    expect(rows.get("1010")?.debit).toBe("60.00"); // EUR 50 x 1.20 reporting
  });
});
