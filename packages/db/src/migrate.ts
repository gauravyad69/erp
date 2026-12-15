import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDbFromConnectionString } from "./client.js";

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "postgres://erp:erp@localhost:5432/erp";
  const { db, pool } = createDbFromConnectionString(url);
  const here = dirname(fileURLToPath(import.meta.url)); // src/ (tsx) or dist/
  const pkgRoot = join(here, "..");
  await migrate(db, { migrationsFolder: join(pkgRoot, "drizzle") });
  const rls = await readFile(join(pkgRoot, "sql", "rls.sql"), "utf8");
  await pool.query(rls);
  await pool.end();
  console.log("migrations + RLS applied");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
