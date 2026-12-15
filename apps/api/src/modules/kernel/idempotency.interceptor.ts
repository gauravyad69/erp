import {
  ConflictException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { createHash } from "node:crypto";
import { Observable, from, switchMap } from "rxjs";
import { and, eq } from "drizzle-orm";
import { idempotencyKeys, withTenant, type DbLike } from "@erp/db";
import { serializeBigInts } from "./bigint.interceptor.js";
import { DRIZZLE_DB, type AuthenticatedRequest } from "./types.js";

/**
 * Idempotency-Key handling (docs/specs/api-conventions.md):
 * same tenant + key + same payload -> stored response, handler not re-run.
 * same key + different payload -> 409. Applies only when the header is sent
 * (posting endpoints additionally require it, via IdempotencyRequiredGuard).
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DbLike) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const keyHeader = req.headers["idempotency-key"];
    const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
    const tenantId = req.principal?.tenantId;
    if (!key || !tenantId || req.method !== "POST") {
      return next.handle();
    }
    const requestHash = createHash("sha256")
      .update(JSON.stringify(req.body ?? {}))
      .digest("hex");

    return from(this.lookup(tenantId, key, requestHash)).pipe(
      switchMap((stored) => {
        if (stored) return from(Promise.resolve(stored));
        return next.handle().pipe(
          // store after success via tap-like switchMap on completion value
          switchMap(async (value) => {
            await this.store(tenantId, key, requestHash, value);
            return value;
          }),
        );
      }),
    );
  }

  private async lookup(
    tenantId: string,
    key: string,
    requestHash: string,
  ): Promise<unknown | null> {
    return withTenant(this.db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key)));
      if (!row) return null;
      if (row.requestHash !== requestHash) {
        throw new ConflictException("Idempotency-Key was reused with a different payload");
      }
      return row.responseBody;
    });
  }

  private async store(
    tenantId: string,
    key: string,
    requestHash: string,
    value: unknown,
  ): Promise<void> {
    try {
      await withTenant(this.db, tenantId, async (tx) => {
        await tx.insert(idempotencyKeys).values({
          tenantId,
          key,
          requestHash,
          responseStatus: 200,
          responseBody: serializeBigInts(value ?? {}) as Record<string, unknown>,
        });
      });
    } catch {
      // A concurrent identical request may have stored first; replay safety is
      // also guaranteed by domain-level unique constraints (see ledger spec).
    }
  }
}
