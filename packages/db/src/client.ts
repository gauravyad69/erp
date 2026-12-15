import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { Pool } from "pg";
import { schema, type Schema } from "./schema.js";

export type Db = NodePgDatabase<Schema>;
export type DbLike = Db | PgliteDatabase<Schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export function createDbFromPool(pool: Pool): Db {
  return drizzle(pool, { schema });
}

export function createDbFromConnectionString(connectionString: string): { db: Db; pool: Pool } {
  const pool = new Pool({ connectionString });
  return { db: createDbFromPool(pool), pool };
}

export function createDbFromPglite(client: unknown): PgliteDatabase<Schema> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return drizzlePglite(client as any, { schema }) as PgliteDatabase<Schema>;
}

/**
 * Run work in a transaction with the RLS tenant context set transaction-locally.
 * tenantId must already be validated server-side (membership check).
 */
export async function withTenant<T>(
  db: DbLike,
  tenantId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  // drizzle-orm/pglite and node-postgres both expose .transaction()
  const run = (db as Db).transaction.bind(db) as (
    cb: (tx: Tx) => Promise<T>,
  ) => Promise<T>;
  return run(async (tx) => {
    const { sql } = await import("drizzle-orm");
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}
