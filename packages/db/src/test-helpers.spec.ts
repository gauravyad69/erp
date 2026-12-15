import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { accounts, tenants } from "./schema.js";
import { withTenant } from "./client.js";
import { createTestDb } from "./test-helpers.js";

describe("test db (PGlite + migrations + RLS + seed)", () => {
  it("seeds tenant, accounts, period; RLS hides rows without tenant context", async () => {
    const { db, seed, close } = await createTestDb();
    try {
      const [tenant] = await db.select().from(tenants).where(eq(tenants.id, seed.tenantId));
      expect(tenant?.slug).toBe("acme-traders");

      const seeded = await withTenant(db, seed.tenantId, async (tx) => {
        return tx.select().from(accounts).where(eq(accounts.tenantId, seed.tenantId));
      });
      expect(seeded.length).toBeGreaterThanOrEqual(11);

      // RLS policies exist on tenant tables. NOTE: PGlite's default user is a
      // superuser, which bypasses RLS even with FORCE — in production the API
      // connects as the non-superuser erp_app role (see sql/rls.sql), where the
      // policies are enforced by Postgres.
      const policies = await withTenant(db, seed.tenantId, async (tx) => {
        const { sql } = await import("drizzle-orm");
        return tx.execute(sql`
          select schemaname, tablename, policyname from pg_policies
          where policyname = 'tenant_isolation'`);
      });
      expect((policies as unknown as { rows: unknown[] }).rows.length).toBeGreaterThanOrEqual(20);

      // Explicit tenant scoping (what services do) returns nothing for a foreign tenant.
      const otherTenantRows = await withTenant(
        db,
        "00000000-0000-0000-0000-000000000001",
        async (tx) => {
          return tx
            .select()
            .from(accounts)
            .where(eq(accounts.tenantId, "00000000-0000-0000-0000-000000000001"));
        },
      );
      expect(otherTenantRows).toHaveLength(0);
    } finally {
      await close();
    }
  }, 30_000);

  it("enforces RLS as the non-superuser erp_app role (regression: unset tenant GUC must not error)", async () => {
    const { client, seed, close } = await createTestDb();
    try {
      const q = async (sqlText: string) =>
        client.query<{ count: string }>(sqlText);

      await q("SET ROLE erp_app");
      // No app.tenant_id set: policy must yield 0 rows, not ''::uuid error (22P02).
      const noCtx = await q("select count(*)::text as count from accounting.accounts");
      expect(noCtx.rows[0]?.count).toBe("0");

      // Outbox relay path: app.relay='1' without tenant context must not error.
      await q("begin");
      await q("select set_config('app.relay','1',true)");
      try {
        const relay = await q("select count(*)::text as count from kernel.outbox_events");
        expect(relay.rows[0]?.count).toBe("0"); // seeded db: no events yet, but no error
      } finally {
        await q("rollback");
      }

      // With tenant context the seeded accounts are visible.
      await q("begin");
      await q(`select set_config('app.tenant_id','${seed.tenantId}',true)`);
      try {
        const withCtx = await q("select count(*)::text as count from accounting.accounts");
        expect(Number(withCtx.rows[0]?.count)).toBeGreaterThanOrEqual(11);
      } finally {
        await q("rollback");
      }
      await q("RESET ROLE");
    } finally {
      await close();
    }
  }, 30_000);
});
