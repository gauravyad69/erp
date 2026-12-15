import { ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import type { DbLike } from "@erp/db";
import { createTestDb, type SeedResult } from "@erp/db/test-helpers";
import { AppModule } from "../app.module.js";
import { DRIZZLE_DB } from "../modules/kernel/types.js";

export interface TestApp {
  app: INestApplication;
  db: DbLike;
  seed: SeedResult;
  close: () => Promise<void>;
}

export async function createTestApp(): Promise<TestApp> {
  process.env.OUTBOX_DISABLED = "1";
  process.env.JWT_SECRET = "test-secret-at-least-32-characters-long";
  const { db, seed, close } = await createTestDb();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DRIZZLE_DB)
    .useValue(db)
    .compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix("api/v1");
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.use(
    (req: { headers: Record<string, string | undefined>; id?: string }, _res: unknown, next: () => void) => {
      req.id = req.headers["x-request-id"] ?? randomUUID();
      next();
    },
  );
  await app.init();
  return {
    app,
    db,
    seed,
    close: async () => {
      await app.close();
      await close();
    },
  };
}

export function authHeaders(token: string, tenantId: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "X-Tenant-Id": tenantId,
    "Content-Type": "application/json",
  };
}
