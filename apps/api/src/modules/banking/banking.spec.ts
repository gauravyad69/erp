import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("banking: accounts, CSV import, matching", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;
  let bankId: string;
  let paymentId: string;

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

  it("creates a bank account bound to GL 1010 and imports a statement CSV", async () => {
    const acct = await http()
      .post("/api/v1/banking/accounts")
      .set(H())
      .send({ code: "BANK-1", name: "Operating", glAccountCode: "1010", currency: "USD", openingBalance: "1000.00" });
    expect(acct.status).toBe(201);
    bankId = acct.body.id as string;

    const csv = [
      "date,description,amount,reference",
      "2026-12-01,Customer payment,250.00,REF-1",
      '2026-12-02,"Fee, bank charge",-5.00,REF-2',
    ].join("\n");
    const imp = await http().post(`/api/v1/banking/accounts/${bankId}/import`).set(H()).send({ csv });
    expect(imp.status).toBe(201);
    expect(imp.body.imported).toBe(2);

    const lines = await http().get(`/api/v1/banking/accounts/${bankId}/statement-lines`).set(H());
    expect(lines.body).toHaveLength(2);
    expect(lines.body[1].description).toBe("Fee, bank charge");
    expect(lines.body[1].amountMinor).toBe("-500");
  });

  it("matches a statement line to an equal payment; wrong amount rejected", async () => {
    const inv = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [{ description: "Widgets", quantity: "1", unitPrice: "250.00", accountCode: "4000" }],
      });
    expect(inv.status).toBe(201);
    const pay = await http()
      .post("/api/v1/payments")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({ direction: "receipt", amount: "250.00", accountCode: "1010", allocations: [{ invoiceId: inv.body.id }] });
    expect(pay.status).toBe(201);
    paymentId = pay.body.id as string;

    const lines = await http().get(`/api/v1/banking/accounts/${bankId}/statement-lines?unmatchedOnly=true`).set(H());
    const line250 = (lines.body as Array<{ id: string; amountMinor: string }>).find((l) => l.amountMinor === "25000")!;
    const lineFee = (lines.body as Array<{ id: string; amountMinor: string }>).find((l) => l.amountMinor === "-500")!;

    const wrong = await http()
      .post(`/api/v1/banking/statement-lines/${lineFee.id}/match`)
      .set(H())
      .send({ paymentId });
    expect(wrong.status).toBe(400);

    const matched = await http()
      .post(`/api/v1/banking/statement-lines/${line250.id}/match`)
      .set(H())
      .send({ paymentId });
    expect(matched.status).toBe(201);
    expect(matched.body.matchedPaymentId).toBe(paymentId);

    const again = await http()
      .post(`/api/v1/banking/statement-lines/${line250.id}/match`)
      .set(H())
      .send({ paymentId });
    expect(again.status).toBe(409);

    const un = await http().post(`/api/v1/banking/statement-lines/${line250.id}/unmatch`).set(H()).send({});
    expect(un.status).toBe(201);
    expect(un.body.matchedPaymentId).toBeNull();
  });
});
