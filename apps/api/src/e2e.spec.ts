import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { memberships, users } from "@erp/db";
import { createTestApp, authHeaders, type TestApp } from "./test/test-app.js";

describe("ERP API e2e (PGlite)", () => {
  let ctx: TestApp;
  let token: string;
  let tenantId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  it("health is public", async () => {
    const res = await request(ctx.app.getHttpServer()).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("rejects bad credentials with 401", async () => {
    const res = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("logs in and returns token + tenant", async () => {
    const res = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeTypeOf("string");
    expect(res.body.tenantId).toBe(tenantId);
    token = res.body.accessToken as string;
  });

  it("requires auth on tenant endpoints", async () => {
    const res = await request(ctx.app.getHttpServer()).get("/api/v1/accounting/accounts");
    expect(res.status).toBe(401);
  });

  it("lists seeded chart of accounts", async () => {
    const res = await request(ctx.app.getHttpServer())
      .get("/api/v1/accounting/accounts")
      .set(authHeaders(token, tenantId));
    expect(res.status).toBe(200);
    const codes = (res.body as Array<{ code: string }>).map((a) => a.code);
    expect(codes).toContain("1100");
    expect(codes).toContain("4000");
  });

  it("rejects foreign tenant id with 403", async () => {
    const res = await request(ctx.app.getHttpServer())
      .get("/api/v1/accounting/accounts")
      .set(authHeaders(token, "00000000-0000-0000-0000-000000000099"));
    expect(res.status).toBe(403);
  });

  it("issues an invoice: posts Dr AR / Cr revenue, idempotent replay is safe", async () => {
    const key = randomUUID();
    const body = {
      customerName: "Walk-in Customer",
      currency: "USD",
      lines: [
        { description: "Widgets", quantity: "2", unitPrice: "50.00", accountCode: "4000" },
        { description: "Service", quantity: "1", unitPriceMinor: "2500", accountCode: "4900" },
      ],
    };
    const res = await request(ctx.app.getHttpServer())
      .post("/api/v1/sales/invoices")
      .set(authHeaders(token, tenantId))
      .set("Idempotency-Key", key)
      .send(body);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("posted");
    expect(res.body.number).toBe("INV-000001");
    expect(res.body.total).toBe("125.00");
    expect(res.body.totalMinor).toBe("12500");

    const replay = await request(ctx.app.getHttpServer())
      .post("/api/v1/sales/invoices")
      .set(authHeaders(token, tenantId))
      .set("Idempotency-Key", key)
      .send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(res.body.id);

    const conflict = await request(ctx.app.getHttpServer())
      .post("/api/v1/sales/invoices")
      .set(authHeaders(token, tenantId))
      .set("Idempotency-Key", key)
      .send({ ...body, customerName: "Someone Else" });
    expect(conflict.status).toBe(409);

    const list = await request(ctx.app.getHttpServer())
      .get("/api/v1/sales/invoices")
      .set(authHeaders(token, tenantId));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
  });

  it("trial balance balances and shows AR debit / revenue credit", async () => {
    const res = await request(ctx.app.getHttpServer())
      .get("/api/v1/accounting/trial-balance")
      .set(authHeaders(token, tenantId));
    expect(res.status).toBe(200);
    expect(res.body.totalDebit).toBe(res.body.totalCredit);
    expect(res.body.totalDebit).toBe("125.00");
    const byCode = new Map<string, { debit: string; credit: string }>(
      (res.body.rows as Array<{ accountCode: string; debit: string; credit: string }>).map((r) => [
        r.accountCode,
        r,
      ]),
    );
    expect(byCode.get("1100")?.debit).toBe("125.00");
    expect(byCode.get("4000")?.credit).toBe("100.00");
    expect(byCode.get("4900")?.credit).toBe("25.00");
  });

  it("voiding the invoice reverses the journal (TB back to zero)", async () => {
    const list = await request(ctx.app.getHttpServer())
      .get("/api/v1/sales/invoices")
      .set(authHeaders(token, tenantId));
    const invoiceId = list.body[0].id as string;

    const res = await request(ctx.app.getHttpServer())
      .post(`/api/v1/sales/invoices/${invoiceId}/void`)
      .set(authHeaders(token, tenantId))
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("void");

    const tb = await request(ctx.app.getHttpServer())
      .get("/api/v1/accounting/trial-balance")
      .set(authHeaders(token, tenantId));
    expect(tb.body.totalDebit).toBe("0.00");
    expect(tb.body.rows).toHaveLength(0);

    const again = await request(ctx.app.getHttpServer())
      .post(`/api/v1/sales/invoices/${invoiceId}/void`)
      .set(authHeaders(token, tenantId))
      .set("Idempotency-Key", randomUUID())
      .send({});
    expect(again.status).toBe(409);
  });

  it("posts a purchase bill (Dr expense / Cr AP)", async () => {
    const res = await request(ctx.app.getHttpServer())
      .post("/api/v1/purchasing/bills")
      .set(authHeaders(token, tenantId))
      .set("Idempotency-Key", randomUUID())
      .send({
        supplierName: "Acme Supplies Ltd",
        currency: "USD",
        lines: [{ description: "Rent", quantity: "1", unitPrice: "1000.00", accountCode: "5100" }],
      });
    expect(res.status).toBe(201);
    expect(res.body.number).toBe("BILL-000001");
    expect(res.body.total).toBe("1000.00");

    const tb = await request(ctx.app.getHttpServer())
      .get("/api/v1/accounting/trial-balance")
      .set(authHeaders(token, tenantId));
    expect(tb.body.totalDebit).toBe("1000.00");
    expect(tb.body.totalCredit).toBe("1000.00");
  });

  it("records stock moves and derives on-hand", async () => {
    const items = await request(ctx.app.getHttpServer())
      .get("/api/v1/inventory/items")
      .set(authHeaders(token, tenantId));
    const whs = await request(ctx.app.getHttpServer())
      .get("/api/v1/inventory/warehouses")
      .set(authHeaders(token, tenantId));
    const itemId = items.body[0].id as string;
    const warehouseId = whs.body[0].id as string;

    for (const quantity of ["10", "-3"]) {
      const res = await request(ctx.app.getHttpServer())
        .post("/api/v1/inventory/stock-moves")
        .set(authHeaders(token, tenantId))
        .send({ itemId, warehouseId, quantity, unitCostMinor: "500", currency: "USD" });
      expect(res.status).toBe(201);
    }
    const stock = await request(ctx.app.getHttpServer())
      .get("/api/v1/inventory/stock")
      .set(authHeaders(token, tenantId));
    expect(stock.body).toHaveLength(1);
    expect(stock.body[0].quantity).toBe("7.0000");
  });

  it("viewer role cannot create invoices (403)", async () => {
    const { db } = ctx;
    const [viewer] = await db
      .insert(users)
      .values({
        email: "viewer@acme.test",
        name: "Viewer",
        passwordHash: await bcrypt.hash("Admin123!", 10),
      })
      .returning();
    await db.insert(memberships).values({ tenantId, userId: viewer!.id, role: "viewer" });

    const login = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: "viewer@acme.test", password: "Admin123!" });
    expect(login.status).toBe(201);

    const res = await request(ctx.app.getHttpServer())
      .post("/api/v1/sales/invoices")
      .set(authHeaders(login.body.accessToken as string, tenantId))
      .set("Idempotency-Key", randomUUID())
      .send({
        customerName: "X",
        currency: "USD",
        lines: [{ quantity: "1", unitPrice: "1.00", accountCode: "4000" }],
      });
    expect(res.status).toBe(403);
  });
});
