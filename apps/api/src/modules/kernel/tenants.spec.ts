import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("tenant provisioning + member administration", () => {
  let ctx: TestApp;
  let tenantId: string; // seeded acme tenant
  let adminToken: string;
  let newTenantId: string;
  let memberUserId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
    const res = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    adminToken = res.body.accessToken as string;
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  const http = () => request(ctx.app.getHttpServer());
  const H = (token: string = adminToken, t: string = tenantId) => authHeaders(token, t);

  it("provisions a new tenant (caller becomes owner) and rejects duplicate slugs", async () => {
    const res = await http()
      .post("/api/v1/tenants")
      .set(H())
      .send({ name: "Second Co", slug: "second-co", baseCurrency: "USD" });
    expect(res.status).toBe(201);
    newTenantId = res.body.id as string;
    expect(newTenantId).toBeTruthy();

    const dup = await http()
      .post("/api/v1/tenants")
      .set(H())
      .send({ name: "Second Co Again", slug: "second-co" });
    expect(dup.status).toBe(409);
  });

  it("re-login picks up the new membership; invite creates user + membership", async () => {
    const login = await http()
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    const token2 = login.body.accessToken as string;

    const invite = await http()
      .post(`/api/v1/tenants/${newTenantId}/members`)
      .set(H(token2, newTenantId))
      .send({ email: "newbie@second.test", name: "New Bie", password: "Admin123!", role: "viewer" });
    expect(invite.status).toBe(201);
    memberUserId = invite.body.userId as string;

    const list = await http()
      .get(`/api/v1/tenants/${newTenantId}/members`)
      .set(H(token2, newTenantId));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);
  });

  it("invited user can log into the new tenant; role patch + removal work", async () => {
    const login = await http()
      .post("/api/v1/auth/login")
      .send({ email: "newbie@second.test", password: "Admin123!" });
    expect(login.status).toBe(201);
    expect(login.body.tenantId).toBe(newTenantId);

    const relogin = await http()
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    const token2 = relogin.body.accessToken as string;

    const patch = await http()
      .patch(`/api/v1/tenants/${newTenantId}/members/${memberUserId}`)
      .set(H(token2, newTenantId))
      .send({ role: "accountant" });
    expect(patch.status).toBe(200);
    expect(patch.body.role).toBe("accountant");

    const del = await http()
      .delete(`/api/v1/tenants/${newTenantId}/members/${memberUserId}`)
      .set(H(token2, newTenantId));
    expect(del.status).toBe(200);

    const again = await http()
      .post("/api/v1/auth/login")
      .send({ email: "newbie@second.test", password: "Admin123!" });
    expect(again.body.tenantId).toBeNull();
  });

  it("protects the last owner from demotion and removal", async () => {
    const login = await http()
      .post("/api/v1/auth/login")
      .send({ email: "admin@acme.test", password: "Admin123!" });
    const token2 = login.body.accessToken as string;
    const adminUserId = ctx.seed.userId;

    const demote = await http()
      .patch(`/api/v1/tenants/${newTenantId}/members/${adminUserId}`)
      .set(H(token2, newTenantId))
      .send({ role: "viewer" });
    expect(demote.status).toBe(409);

    const remove = await http()
      .delete(`/api/v1/tenants/${newTenantId}/members/${adminUserId}`)
      .set(H(token2, newTenantId));
    expect(remove.status).toBe(409);
  });

  it("non-manager roles cannot administer members (403)", async () => {
    const invite = await http()
      .post(`/api/v1/tenants/${tenantId}/members`)
      .set(H())
      .send({ email: "limited@acme.test", name: "Limited", password: "Admin123!", role: "viewer" });
    expect(invite.status).toBe(201);

    const login = await http()
      .post("/api/v1/auth/login")
      .send({ email: "limited@acme.test", password: "Admin123!" });
    const viewerToken = login.body.accessToken as string;

    const list = await http().get(`/api/v1/tenants/${tenantId}/members`).set(H(viewerToken));
    expect(list.status).toBe(403);
  });
});
