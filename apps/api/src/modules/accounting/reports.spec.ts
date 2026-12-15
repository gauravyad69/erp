import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("financial reports (P&L, balance sheet, GL, aging, valuation)", () => {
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
  const year = new Date().getUTCFullYear();
  const today = new Date().toISOString().slice(0, 10);

  it("seeds activity: taxed invoice $100+10% tax, expense bill $30, partial receipt $40", async () => {
    const inv = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [{ description: "Taxed", quantity: "1", unitPrice: "100.00", accountCode: "4000", taxRatePercent: "10" }],
      });
    expect(inv.status).toBe(201);

    const bill = await http()
      .post("/api/v1/purchasing/bills")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        supplierName: "Supplier Co",
        currency: "USD",
        lines: [{ description: "Rent", quantity: "1", unitPrice: "30.00", accountCode: "5100" }],
      });
    expect(bill.status).toBe(201);

    const pay = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        direction: "receipt",
        amount: "40.00",
        allocations: [{ invoiceId: inv.body.id as string, amount: "40.00" }],
      });
    expect(pay.status).toBe(201);
  });

  it("profit & loss: income 100, expenses 30, net profit 70", async () => {
    const res = await http().get(`/api/v1/accounting/reports/profit-loss?from=${year}-01-01&to=${today}`).set(H());
    expect(res.status).toBe(200);
    expect(res.body.totalIncome).toBe("100.00");
    expect(res.body.totalExpenses).toBe("30.00");
    expect(res.body.netProfit).toBe("70.00");
  });

  it("balance sheet balances: assets 110 = liabilities 40 + equity/earnings 70", async () => {
    const res = await http().get(`/api/v1/accounting/reports/balance-sheet?asOf=${today}`).set(H());
    expect(res.status).toBe(200);
    expect(res.body.totalAssets).toBe("110.00");
    expect(res.body.totalLiabilities).toBe("40.00");
    expect(res.body.totalEquity).toBe("70.00");
    expect(res.body.balanced).toBe(true);
  });

  it("general ledger for cash shows the receipt with running balance", async () => {
    const res = await http().get("/api/v1/accounting/reports/general-ledger?accountCode=1010").set(H());
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0].debit).toBe("40.00");
    expect(res.body.rows[0].runningBalance).toBe("40.00");
  });

  it("remaining-balance aging: AR 70 current, AP 30 current", async () => {
    const ar = await http().get("/api/v1/payments/reports/ar-aging").set(H());
    expect(ar.status).toBe(200);
    expect(ar.body.currencies.USD.current).toBe("70.00");

    const ap = await http().get("/api/v1/payments/reports/ap-aging").set(H());
    expect(ap.status).toBe(200);
    expect(ap.body.currencies.USD.current).toBe("30.00");
  });

  it("inventory valuation at weighted-average cost", async () => {
    const items = await http().get("/api/v1/inventory/items").set(H());
    const whs = await http().get("/api/v1/inventory/warehouses").set(H());
    const stockIn = await http()
      .post("/api/v1/inventory/stock-moves")
      .set(H())
      .send({ itemId: items.body[0].id, warehouseId: whs.body[0].id, quantity: "4", unitCostMinor: "500", currency: "USD" });
    expect(stockIn.status).toBe(201);

    const res = await http().get("/api/v1/inventory/valuation").set(H());
    expect(res.status).toBe(200);
    expect(res.body.rows[0].valueMinor).toBe("2000");
    expect(res.body.total).toBe("20.00");
  });
});
