import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import {
  accounts,
  customers,
  fiscalPeriods,
  items,
  memberships,
  tenants,
  users,
  warehouses,
} from "./schema.js";
import { createDbFromConnectionString, withTenant, type DbLike } from "./client.js";

export const SEED_ACCOUNTS: Array<{
  code: string;
  name: string;
  type: "asset" | "liability" | "equity" | "income" | "expense";
}> = [
  { code: "1010", name: "Cash", type: "asset" },
  { code: "1100", name: "Accounts Receivable", type: "asset" },
  { code: "1200", name: "Inventory", type: "asset" },
  { code: "1500", name: "Fixed Assets", type: "asset" },
  { code: "1510", name: "Accumulated Depreciation", type: "asset" },
  { code: "2000", name: "Accounts Payable", type: "liability" },
  { code: "2100", name: "Tax Payable", type: "liability" },
  { code: "3000", name: "Opening Balance Equity", type: "equity" },
  { code: "3100", name: "Retained Earnings", type: "equity" },
  { code: "4000", name: "Revenue", type: "income" },
  { code: "4900", name: "Other Income", type: "income" },
  { code: "5000", name: "Cost of Goods Sold", type: "expense" },
  { code: "5100", name: "Operating Expenses", type: "expense" },
  { code: "5200", name: "Salaries Expense", type: "expense" },
];

export interface SeedResult {
  tenantId: string;
  userId: string;
  email: string;
}

/** Idempotent seed used by `db:seed` and by integration tests (PGlite). */
export async function seedDatabase(
  db: DbLike,
  opts: { email?: string; password?: string; tenantName?: string } = {},
): Promise<SeedResult> {
  const email = opts.email ?? process.env.ADMIN_EMAIL ?? "admin@acme.test";
  const password = opts.password ?? process.env.ADMIN_PASSWORD ?? "Admin123!";
  const tenantName = opts.tenantName ?? "Acme Traders";
  const slug = "acme-traders";

  let [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug));
  if (!tenant) {
    [tenant] = await db
      .insert(tenants)
      .values({ name: tenantName, slug, baseCurrency: "USD", timezone: "UTC" })
      .returning();
  }
  if (!tenant) throw new Error("seed: tenant missing");

  let [user] = await db.select().from(users).where(eq(users.email, email));
  if (!user) {
    const passwordHash = await bcrypt.hash(password, 10);
    [user] = await db
      .insert(users)
      .values({ email, name: "Acme Admin", passwordHash })
      .returning();
  }
  if (!user) throw new Error("seed: user missing");

  await withTenant(db, tenant.id, async (tx) => {
    await tx
      .insert(memberships)
      .values({ tenantId: tenant.id, userId: user.id, role: "owner" })
      .onConflictDoNothing();
    for (const acct of SEED_ACCOUNTS) {
      await tx
        .insert(accounts)
        .values({ tenantId: tenant.id, ...acct })
        .onConflictDoNothing();
    }
    const year = new Date().getUTCFullYear();
    await tx
      .insert(fiscalPeriods)
      .values({
        tenantId: tenant.id,
        code: `${year}`,
        startDate: `${year}-01-01`,
        endDate: `${year}-12-31`,
      })
      .onConflictDoNothing();
    await tx
      .insert(customers)
      .values({ tenantId: tenant.id, code: "CUST-1", name: "Walk-in Customer" })
      .onConflictDoNothing();
    await tx
      .insert(items)
      .values({ tenantId: tenant.id, sku: "WIDGET-1", name: "Widget", uom: "EA" })
      .onConflictDoNothing();
    await tx
      .insert(warehouses)
      .values({ tenantId: tenant.id, code: "MAIN", name: "Main Warehouse" })
      .onConflictDoNothing();
  });

  return { tenantId: tenant.id, userId: user.id, email };
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "postgres://erp:erp@localhost:5432/erp";
  const { db, pool } = createDbFromConnectionString(url);
  const result = await seedDatabase(db);
  await pool.end();
  console.log(`seeded tenant ${result.tenantId} admin ${result.email}`);
}

const isMain = import.meta.url === `file://${process.argv[1] ?? ""}`;
if (isMain) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
