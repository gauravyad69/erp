import { Injectable, UnauthorizedException } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { eq } from "drizzle-orm";
import { memberships, users, type DbLike } from "@erp/db";
import type { TenantRole } from "./permissions.js";
import { DRIZZLE_DB, type MembershipClaim, type Principal } from "./types.js";

const TOKEN_TTL = "8h";

function secret(): Uint8Array {
  const s = process.env.JWT_SECRET ?? "dev-only-secret-change-me-32chars!!";
  return new TextEncoder().encode(s);
}

export interface LoginResult {
  accessToken: string;
  user: { id: string; email: string; name: string };
  tenantId: string | null;
  memberships: MembershipClaim[];
}

@Injectable()
export class AuthService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DbLike) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email));
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid email or password");
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw new UnauthorizedException("Invalid email or password");

    // Memberships carry app.user_id for the self-select RLS policy.
    const { sql } = await import("drizzle-orm");
    const rows = await (this.db as import("@erp/db").Db).transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${user.id}, true)`);
      return tx
        .select()
        .from(memberships)
        .where(eq(memberships.userId, user.id));
    });
    const claims: MembershipClaim[] = rows.map((m) => ({
      tenantId: m.tenantId,
      role: m.role as unknown as TenantRole,
    }));

    const accessToken = await new SignJWT({ email: user.email, memberships: claims })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(TOKEN_TTL)
      .sign(secret());

    return {
      accessToken,
      user: { id: user.id, email: user.email, name: user.name },
      tenantId: claims[0]?.tenantId ?? null,
      memberships: claims,
    };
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
