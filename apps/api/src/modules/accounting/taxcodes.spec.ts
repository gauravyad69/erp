import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("tax codes", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;
  let taxCodeId: string;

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

  it("creates and lists a tax code; duplicate code conflicts", async () => {
    const res = await http()
      .post("/api/v1/accounting/tax-codes")
      .set(H())
      .send({ code: "VAT10", name: "Standard VAT", ratePercent: "10" });
    expect(res.status).toBe(201);
    taxCodeId = res.body.id as string;

    const dup = await http()
      .post("/api/v1/accounting/tax-codes")
      .set(H())
      .send({ code: "VAT10", name: "Dup", ratePercent: "5" });
    expect(dup.status).toBe(409);

    const list = await http().get("/api/v1/accounting/tax-codes").set(H());
    expect(list.body).toHaveLength(1);
  });

  it("invoice line with taxCodeId uses code rate and posts to 2100 by default", async () => {
    const inv = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [
          { description: "Taxed", quantity: "1", unitPrice: "200.00", accountCode: "4000", taxCodeId },
        ],
      });
    expect(inv.status).toBe(201);
    expect(inv.body.taxTotal).toBe("20.00");
    expect(inv.body.total).toBe("220.00");
    expect(inv.body.lines[0].taxCodeId).toBe(taxCodeId);

    const tb = await http().get("/api/v1/accounting/trial-balance").set(H());
    const row2100 = (tb.body.rows as Array<{ accountCode: string; credit: string }>).find((r) => r.accountCode === "2100");
    expect(row2100?.credit).toBe("20.00");

    const report = await http().get("/api/v1/sales/tax-report").set(H());
    expect(report.status).toBe(200);
    expect(report.body.rows[0].taxTotal).toBe("20.00");
  });

  it("deactivated tax code is rejected on new invoices", async () => {
    const off = await http().patch(`/api/v1/accounting/tax-codes/${taxCodeId}`).set(H()).send({ isActive: false });
    expect(off.status).toBe(200);

    const inv = await http()
      .post("/api/v1/sales/invoices")
      .set(H())
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "Walk-in Customer",
        currency: "USD",
        lines: [{ description: "X", quantity: "1", unitPrice: "10.00", accountCode: "4000", taxCodeId }],
      });
    expect(inv.status).toBe(400);
  });
});
