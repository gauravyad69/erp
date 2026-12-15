import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, authHeaders, type TestApp } from "../../test/test-app.js";

describe("auth: refresh rotation, reuse detection, logout, login rate limit", () => {
  let ctx: TestApp;
  let tenantId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    tenantId = ctx.seed.tenantId;
  }, 60_000);

  afterAll(async () => {
    await ctx.close();
  });

  const http = () => request(ctx.app.getHttpServer());
  const login = () =>
    http().post("/api/v1/auth/login").send({ email: "admin@acme.test", password: "Admin123!" });

  it("login returns a refresh token; refresh rotates it", async () => {
    const first = await login();
    expect(first.status).toBe(201);
    expect(first.body.refreshToken).toBeTypeOf("string");

    const refreshed = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: first.body.refreshToken });
    expect(refreshed.status).toBe(201);
    expect(refreshed.body.refreshToken).toBeTypeOf("string");
    expect(refreshed.body.refreshToken).not.toBe(first.body.refreshToken);

    // new access token works
    const accounts = await http()
      .get("/api/v1/accounting/accounts")
      .set(authHeaders(refreshed.body.accessToken as string, tenantId));
    expect(accounts.status).toBe(200);
  });

  it("reusing a rotated refresh token revokes every session", async () => {
    const first = await login();
    const rotated = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: first.body.refreshToken });
    expect(rotated.status).toBe(201);

    const reuse = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: first.body.refreshToken });
    expect(reuse.status).toBe(401);

    // theft response: even the legitimately rotated token is now dead
    const after = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: rotated.body.refreshToken });
    expect(after.status).toBe(401);
  });

  it("logout revokes the refresh token", async () => {
    const first = await login();
    const out = await http()
      .post("/api/v1/auth/logout")
      .send({ refreshToken: first.body.refreshToken });
    expect(out.status).toBe(201);

    const refresh = await http()
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: first.body.refreshToken });
    expect(refresh.status).toBe(401);
  });

  it("rate limits repeated login attempts (429 after 5/min)", async () => {
    const email = "brute-force-target@acme.test";
    for (let i = 0; i < 5; i++) {
      const res = await http().post("/api/v1/auth/login").send({ email, password: "wrong" });
      expect(res.status).toBe(401);
    }
    const sixth = await http().post("/api/v1/auth/login").send({ email, password: "wrong" });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("RATE_LIMITED");
  });
});
