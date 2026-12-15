import { Injectable, UnauthorizedException } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, isNull } from "drizzle-orm";
import { memberships, refreshTokens, users, type DbLike } from "@erp/db";
import type { TenantRole } from "./permissions.js";
import { DRIZZLE_DB, type MembershipClaim, type Principal } from "./types.js";

const ACCESS_TTL = "15m";
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function secret(): Uint8Array {
  const s = process.env.JWT_SECRET ?? "dev-only-secret-change-me-32chars!!";
  return new TextEncoder().encode(s);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string };
  tenantId: string | null;
  memberships: MembershipClaim[];
}

/**
 * Auth: bcrypt password check, short-lived HS256 access JWT (jose),
 * opaque rotating refresh tokens (only SHA-256 hashes stored).
 * Refresh rotates on every use; presenting an already-rotated token is
 * treated as theft: all of the user's refresh tokens are revoked.
 */
@Injectable()
export class AuthService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DbLike) {}

  private async loadMemberships(userId: string): Promise<MembershipClaim[]> {
    const { sql } = await import("drizzle-orm");
    const rows = await (this.db as import("@erp/db").Db).transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return tx.select().from(memberships).where(eq(memberships.userId, userId));
    });
    return rows.map((m) => ({
      tenantId: m.tenantId,
      role: m.role as unknown as TenantRole,
    }));
  }

  private async issueAccessToken(user: { id: string; email: string }, claims: MembershipClaim[]): Promise<string> {
    return new SignJWT({ email: user.email, memberships: claims })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(ACCESS_TTL)
      .sign(secret());
  }

  private async createRefreshToken(userId: string): Promise<{ token: string; id: string }> {
    const token = randomBytes(32).toString("base64url");
    const [row] = await this.db
      .insert(refreshTokens)
      .values({
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      })
      .returning();
    return { token, id: row?.id ?? "" };
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email));
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid email or password");
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw new UnauthorizedException("Invalid email or password");

    const claims = await this.loadMemberships(user.id);
    const accessToken = await this.issueAccessToken(user, claims);
    const { token: refreshToken } = await this.createRefreshToken(user.id);
    return {
      accessToken,
      refreshToken,
      user: { id: user.id, email: user.email, name: user.name },
      tenantId: claims[0]?.tenantId ?? null,
      memberships: claims,
    };
  }

  async refresh(rawToken: string): Promise<LoginResult> {
    const [row] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashToken(rawToken)));
    if (!row) throw new UnauthorizedException("Invalid refresh token");

    if (row.revokedAt) {
      // Reuse of a rotated/revoked token: assume theft, kill every session.
      await this.db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.userId, row.userId), isNull(refreshTokens.revokedAt)));
      throw new UnauthorizedException("Refresh token reuse detected");
    }
    if (row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException("Refresh token expired");
    }

    const [user] = await this.db.select().from(users).where(eq(users.id, row.userId));
    if (!user || !user.isActive) throw new UnauthorizedException("Invalid refresh token");

    const issued = await this.createRefreshToken(user.id);
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date(), replacedById: issued.id, lastUsedAt: new Date() })
      .where(eq(refreshTokens.id, row.id));

    const claims = await this.loadMemberships(user.id);
    const accessToken = await this.issueAccessToken(user, claims);
    return {
      accessToken,
      refreshToken: issued.token,
      user: { id: user.id, email: user.email, name: user.name },
      tenantId: claims[0]?.tenantId ?? null,
      memberships: claims,
    };
  }

  async logout(rawToken: string): Promise<void> {
    const [row] = await this.db
      .select({ id: refreshTokens.id })
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashToken(rawToken)));
    if (row) {
      await this.db
        .update(refreshTokens)
        .set({ revokedAt: new Date(), lastUsedAt: new Date() })
        .where(eq(refreshTokens.id, row.id));
    }
  }

  async verify(token: string): Promise<Principal> {
    let payload: { sub?: string; email?: string; memberships?: MembershipClaim[] };
    try {
      const verified = await jwtVerify(token, secret());
      payload = verified.payload as typeof payload;
    } catch {
      throw new UnauthorizedException("Invalid or expired token");
    }
    if (!payload.sub || !payload.email) {
      throw new UnauthorizedException("Invalid token claims");
    }
    const membershipsClaim = Array.isArray(payload.memberships) ? payload.memberships : [];
    return {
      userId: payload.sub,
      email: payload.email,
      tenantId: null,
      role: null,
      permissions: [],
      memberships: membershipsClaim,
    };
  }
}
