import { HttpException, HttpStatus, Injectable } from "@nestjs/common";

/**
 * In-process sliding-window login rate limiter (v1): max 5 login attempts
 * per minute per (IP + email). Per-instance state — move to Redis/shared
 * store when the API runs multi-replica.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly hits = new Map<string, number[]>();
  static readonly LIMIT = 5;
  static readonly WINDOW_MS = 60_000;

  assertAllowed(key: string): void {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < LoginRateLimiter.WINDOW_MS);
    this.hits.set(key, recent);
    if (recent.length >= LoginRateLimiter.LIMIT) {
      throw new HttpException("Too many login attempts, try again shortly", HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  record(key: string): void {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < LoginRateLimiter.WINDOW_MS);
    recent.push(now);
    this.hits.set(key, recent);
  }
}
