import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from "@nestjs/common";
import { Observable, map } from "rxjs";

/**
 * Drizzle `bigint` columns materialize as JS bigint, which JSON.stringify
 * cannot serialize. Convert bigints to decimal strings at the HTTP boundary
 * (money fields already travel as strings — see docs/specs/api-conventions.md).
 */
export function serializeBigInts<T>(value: T): T {
  if (typeof value === "bigint") return value.toString() as T;
  if (Array.isArray(value)) return value.map((v) => serializeBigInts(v)) as T;
  if (value !== null && typeof value === "object" && value instanceof Date === false) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeBigInts(v);
    }
    return out as T;
  }
  return value;
}

@Injectable()
export class BigIntInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((value: unknown) => serializeBigInts(value)));
  }
}
