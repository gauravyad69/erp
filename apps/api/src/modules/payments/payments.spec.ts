import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("payments (receipts, allocations, settlement)", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
    const res = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    token = res.body.accessToken as string;
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  const http = () => request(ctx.app.getHttpServer());
  const H = () => authHeaders(token, tenantId);

  async function makeInvoice(amount: string): Promise<string> {
    const res = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [{ description: "Widgets", quantity: "1", unitPrice: amount, accountCode: "4000" }],
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function invoiceStatus(id: string): Promise<string> {
    const res = await http().get(`/api/v1/sales/invoices/${id}`).set(H());
    expect(res.status).toBe(200);
    return res.body.status as string;
  }

  async function trialBalance() {
    const res = await http().get("/api/v1/accounting/trial-balance").set(H());
    expect(res.status).toBe(200);
    return res.body as {
      totalDebit: string;
      totalCredit: string;
      rows: Array<{ accountCode: string; debit: string; credit: string }>;
    };
  }

  it("receipt settles an invoice in full (Dr Cash / Cr AR)", async () => {
    const invoiceId = await makeInvoice("100.00");
    const key = randomUUID();
    const body = {
      direction: "receipt",
      amount: "100.00",
      currency: "USD",
      accountCode: "1010",
      allocations: [{ invoiceId }],
    };
    const res = await http().post("/api/v1/payments").set(H()).set("Idempotency-Key", key).send(body);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("posted");
    expect(res.body.amount).toBe("100.00");
    expect(res.body.allocations).toHaveLength(1);

    // idempotent replay returns the same payment, no double-settlement
    const replay = await http().post("/api/v1/payments").set(H()).set("Idempotency-Key", key).send(body);
    expect(replay.body.id).toBe(res.body.id);

    expect(await invoiceStatus(invoiceId)).toBe("paid");

    const tb = await trialBalance();
    expect(tb.totalDebit).toBe("100.00");
    expect(tb.totalCredit).toBe("100.00");
    const byCode = new Map(tb.rows.map((r) => [r.accountCode, r]));
    expect(byCode.get("1010")?.debit).toBe("100.00"); // cash in
    expect(byCode.get("1100")).toBeUndefined(); // AR fully settled, nets out
    expect(byCode.get("4000")?.credit).toBe("100.00");
  });

  it("partial receipt moves invoice to partially_paid; over-allocation is rejected", async () => {
    const invoiceId = await makeInvoice("50.00");

    const over = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        direction: "receipt",
        amount: "60.00",
        allocations: [{ invoiceId, amount: "60.00" }],
      });
    expect(over.status).toBe(422);

    const res = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        direction: "receipt",
        amount: "20.00",
        allocations: [{ invoiceId, amount: "20.00" }],
      });
    expect(res.status).toBe(201);
    expect(await invoiceStatus(invoiceId)).toBe("partially_paid");

    const open = await http().get("/api/v1/payments/open-documents?direction=receipt").set(H());
    expect(open.status).toBe(200);
    const doc = (open.body as Array<{ id: string; remaining: string }>).find((d) => d.id === invoiceId);
    expect(doc?.remaining).toBe("30.00");
  });

  it("voiding a payment reverses the journal and de-allocates", async () => {
    const invoiceId = await makeInvoice("40.00");
    const pay = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ direction: "receipt", amount: "40.00", allocations: [{ invoiceId }] });
    expect(pay.status).toBe(201);
    expect(await invoiceStatus(invoiceId)).toBe("paid");

    const before = await trialBalance();
    expect(before.rows.find((r) => r.accountCode === "1010")?.debit).toBe("160.00"); // 100 + 20 partial + 40

    const voidRes = await http()
      .post(`/api/v1/payments/${pay.body.id as string}/void`)
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(voidRes.status).toBe(201);
    expect(voidRes.body.status).toBe("void");
    expect(await invoiceStatus(invoiceId)).toBe("posted");

    const after = await trialBalance();
    expect(after.rows.find((r) => r.accountCode === "1010")?.debit).toBe("120.00"); // 160 - 40 voided
    expect(after.rows.find((r) => r.accountCode === "1100")?.debit).toBe("70.00"); // 50 partial-invoice AR remainder + 40 reopened - 20 partial receipt... AR gross debits net: 50+40-20=70
  });

  it("supplier payment settles a purchase bill (Dr AP / Cr Cash)", async () => {
    const bill = await http()
      .post("/api/v1/purchasing/bills")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        supplierName: "Acme Supplies Ltd",
        currency: "USD",
        lines: [{ description: "Rent", quantity: "1", unitPrice: "1000.00", accountCode: "5100" }],
      });
    expect(bill.status).toBe(201);
    const billId = bill.body.id as string;

    const pay = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ direction: "payment", amount: "1000.00", allocations: [{ billId }] });
    expect(pay.status).toBe(201);

    const bills = await http().get("/api/v1/purchasing/bills").set(H());
    const row = (bills.body as Array<{ id: string; status: string }>).find((b) => b.id === billId);
    expect(row?.status).toBe("paid");

    const tb = await trialBalance();
    expect(tb.rows.find((r) => r.accountCode === "2000")).toBeUndefined(); // AP settled
    expect(tb.totalDebit).toBe(tb.totalCredit);
  });

  it("allocations must sum to the payment amount", async () => {
    const invoiceId = await makeInvoice("10.00");
    const res = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        direction: "receipt",
        amount: "10.00",
        allocations: [{ invoiceId, amount: "5.00" }],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("must equal payment amount");
  });
});
