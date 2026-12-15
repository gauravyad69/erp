import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { createDbFromPglite, type DbLike } from "./client.js";
import { seedDatabase, type SeedResult } from "./seed.js";

export type { SeedResult } from "./seed.js";

/** Spin up an in-memory Postgres (PGlite), apply generated migrations + RLS, seed. */
export async function createTestDb(): Promise<{
  db: DbLike;
  seed: SeedResult;
  client: PGlite;
  close: () => Promise<void>;
}> {
  const client = new PGlite();
  const here = dirname(fileURLToPath(import.meta.url)); // src/
  const pkgRoot = join(here, "..");
  const drizzleDir = join(pkgRoot, "drizzle");
  const files = (await readdir(drizzleDir)).filter((f) => f.endsWith(".sql")).sort();
  if (files.length === 0) throw new Error(`no migrations found in ${drizzleDir}; run db:generate first`);
  for (const f of files) {
    await client.exec(await readFile(join(drizzleDir, f), "utf8"));
  }
  await client.exec(await readFile(join(pkgRoot, "sql", "rls.sql"), "utf8"));
  const db = createDbFromPglite(client);
  const seed = await seedDatabase(db);
  return { db, seed, client, close: () => client.close() };
}
