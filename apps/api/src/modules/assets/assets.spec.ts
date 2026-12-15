import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("fixed assets", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;
  let assetId: string;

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

  it("registers an asset with capitalization journal (Dr 1500 / Cr 2000)", async () => {
    const res = await http()
      .post("/api/v1/assets")
      .set(H())
      .send({
        code: "AST-1",
        name: "Delivery Van",
        costMinor: "1200000",
        salvageMinor: "200000",
        usefulLifeMonths: 10,
        acquisitionDate: "2026-01-15",
        capitalize: { creditAccountCode: "2000", postingDate: "2026-01-15" },
      });
    expect(res.status).toBe(201);
    expect(res.body.capitalizationJournalId).toBeTruthy();
    assetId = res.body.id as string;

    const tb = await http().get("/api/v1/accounting/trial-balance").set(H());
    const row = (tb.body.rows as Array<{ accountCode: string; debit: string }>).find((r) => r.accountCode === "1500");
    expect(row?.debit).toBe("12000.00");
  });

  it("depreciates straight-line through a date: (12000-2000)/10 per month", async () => {
    // through 2026-04-15 -> 3 whole months -> 3000.00
    const dep = await http()
      .post(`/api/v1/assets/${assetId}/depreciate`)
      .set(H())
      .send({ postingDate: "2026-04-15" });
    expect(dep.status).toBe(201);
    expect(dep.body.depreciatedMinor).toBe("300000");
    expect(dep.body.bookValue).toBe("9000.00");

    const tb = await http().get("/api/v1/accounting/trial-balance").set(H());
    const rows = new Map(
      (tb.body.rows as Array<{ accountCode: string; debit: string; credit: string }>).map((r) => [r.accountCode, r]),
    );
    expect(rows.get("1510")?.credit).toBe("3000.00");
    expect(rows.get("5100")?.debit).toBe("3000.00");

    // same date again: nothing new to depreciate
    const again = await http()
      .post(`/api/v1/assets/${assetId}/depreciate`)
      .set(H())
      .send({ postingDate: "2026-04-15" });
    expect(again.status).toBe(409);
  });

  it("depreciation caps at salvage value at end of life", async () => {
    // 10 months elapsed by 2026-11-15 (period seeded for current year in tests)
    const dep = await http()
      .post(`/api/v1/assets/${assetId}/depreciate`)
      .set(H())
      .send({ postingDate: "2026-11-15" });
    expect(dep.status).toBe(201);
    expect(dep.body.depreciatedMinor).toBe("1000000"); // cost - salvage
    expect(dep.body.bookValue).toBe("2000.00");

    const disp = await http().post(`/api/v1/assets/${assetId}/dispose`).set(H()).send({});
    expect(disp.status).toBe(201);
    expect(disp.body.status).toBe("disposed");

    const after = await http()
      .post(`/api/v1/assets/${assetId}/depreciate`)
      .set(H())
      .send({ postingDate: "2026-12-15" });
    expect(after.status).toBe(409);
  });
});
