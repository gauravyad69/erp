import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { memberships, users } from "@erp/db";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("HR module (employees ABAC + payroll inputs)", () => {
  let ctx: TestApp;
  let tenantId: string;
  let ownerToken: string;
  let viewerToken: string;
  let salesToken: string;
  let emp1Id: string;
  let emp2Id: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
    const http = () => request(ctx.app.getHttpServer());

    const ownerLogin = await http()
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    ownerToken = ownerLogin.body.accessToken as string;

    const passwordHash = await bcrypt.hash("Admin123!", 10);
    const [viewer] = await ctx.db
      .insert(users)
      .values({ email: "viewer@acme.test", name: "Vera Viewer", passwordHash })
      .returning();
    await ctx.db.insert(memberships).values({ tenantId, userId: viewer!.id, role: "viewer" });
    const [salesUser] = await ctx.db
      .insert(users)
      .values({ email: "sales@acme.test", name: "Sam Sales", passwordHash })
      .returning();
    await ctx.db.insert(memberships).values({ tenantId, userId: salesUser!.id, role: "sales" });

    viewerToken = (
      await http().post("/api/v1/auth/login").send({ email: "viewer@acme.test", password: "Admin123!" })
    ).body.accessToken as string;
    salesToken = (
      await http().post("/api/v1/auth/login").send({ email: "sales@acme.test", password: "Admin123!" })
    ).body.accessToken as string;

    const H = () => authHeaders(ownerToken, tenantId);
    const e1 = await http()
      .post("/api/v1/hr/employees")
      .set(H())
      .send({ code: "EMP-1", name: "Vera Viewer", userId: viewer!.id, department: "Ops" });
    expect(e1.status).toBe(201);
    emp1Id = e1.body.id as string;
    const e2 = await http()
      .post("/api/v1/hr/employees")
      .set(H())
      .send({ code: "EMP-2", name: "Other Person" });
    expect(e2.status).toBe(201);
    emp2Id = e2.body.id as string;
  }, 90_000);

  afterAll(async () => {
    await ctx.close();
  });

  const http = () => request(ctx.app.getHttpServer());

  it("owner lists all employees; duplicate code conflicts", async () => {
    const H = () => authHeaders(ownerToken, tenantId);
    const list = await http().get("/api/v1/hr/employees").set(H());
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);

    const dup = await http().post("/api/v1/hr/employees").set(H()).send({ code: "EMP-1", name: "Copy" });
    expect(dup.status).toBe(409);
  });

  it("linked viewer sees only their own employee record (ABAC)", async () => {
    const H = () => authHeaders(viewerToken, tenantId);
    const list = await http().get("/api/v1/hr/employees").set(H());
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].id).toBe(emp1Id);

    const own = await http().get(`/api/v1/hr/employees/${emp1Id}`).set(H());
    expect(own.status).toBe(200);

    const other = await http().get(`/api/v1/hr/employees/${emp2Id}`).set(H());
    expect(other.status).toBe(404);
  });

  it("sales role has no HR read access (403)", async () => {
    const res = await http()
      .get("/api/v1/hr/employees")
      .set(authHeaders(salesToken, tenantId));
    expect(res.status).toBe(403);
  });

  it("payroll run prepares net = gross - deductions; duplicate period conflicts", async () => {
    const H = () => authHeaders(ownerToken, tenantId);
    const run = await http()
      .post("/api/v1/hr/payroll-runs")
      .set(H())
      .send({
        periodCode: "2026-12",
        lines: [
          { employeeId: emp1Id, grossMinor: "500000", deductionsMinor: "50000" },
          { employeeId: emp2Id, grossMinor: "300000" },
        ],
      });
    expect(run.status).toBe(201);
    expect(run.body.status).toBe("draft");
    const line1 = (run.body.lines as Array<{ employeeId: string; netMinor: string }>).find(
      (l) => l.employeeId === emp1Id,
    );
    expect(line1?.netMinor).toBe("450000");

    const dup = await http()
      .post("/api/v1/hr/payroll-runs")
      .set(H())
      .send({ periodCode: "2026-12", lines: [{ employeeId: emp1Id, grossMinor: "1" }] });
    expect(dup.status).toBe(409);
  });

  it("posting a payroll run journals Dr Salaries / Cr Tax Payable / Cr Cash", async () => {
    const H = () => authHeaders(ownerToken, tenantId);
    const runs = await http().get("/api/v1/hr/payroll-runs").set(H());
    const runId = (runs.body as Array<{ periodCode: string; id: string }>).find((r) => r.periodCode === "2026-12")!.id;

    // ensure 5200 exists even on older seeds
    await http().post("/api/v1/accounting/accounts").set(H()).send({ code: "5200", name: "Salaries Expense", type: "expense" });

    const posted = await http().post(`/api/v1/hr/payroll-runs/${runId}/post`).set(H()).send({});
    expect(posted.status).toBe(201);
    expect(posted.body.status).toBe("posted");
    expect(posted.body.journalEntryId).toBeTruthy();

    const payslips = await http().get(`/api/v1/hr/employees/${emp1Id}/payslips`).set(H());
    expect(payslips.status).toBe(200);
    expect(payslips.body[0].netMinor).toBe("450000");

    const tb = await http().get("/api/v1/accounting/trial-balance").set(H());
    const rows = new Map(
      (tb.body.rows as Array<{ accountCode: string; debit: string; credit: string }>).map((r) => [r.accountCode, r]),
    );
    expect(rows.get("5200")?.debit).toBe("8000.00"); // 500000 + 300000 gross
    expect(rows.get("2100")?.credit).toBe("500.00");
    expect(rows.get("1010")?.credit).toBe("7500.00");

    // double post rejected
    const again = await http().post(`/api/v1/hr/payroll-runs/${runId}/post`).set(H()).send({});
    expect(again.status).toBe(409);
  });

  it("payroll run rejects deductions exceeding gross", async () => {
    const H = () => authHeaders(ownerToken, tenantId);
    const res = await http()
      .post("/api/v1/hr/payroll-runs")
      .set(H())
      .send({
        periodCode: "2027-01",
        lines: [{ employeeId: emp1Id, grossMinor: "100", deductionsMinor: "200" }],
      });
    expect(res.status).toBe(400);
  });
});
