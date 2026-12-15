import { Body, Controller, Get, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsEmail, IsString } from "class-validator";
import { desc, eq } from "drizzle-orm";
import { auditLogs, tenants, withTenant, type DbLike } from "@erp/db";
import { AuthService, type LoginResult } from "./auth.service.js";
import { LoginRateLimiter } from "./rate-limit.service.js";
import { CurrentPrincipal, Public, RequirePermission } from "./decorators.js";
import { PERMISSIONS } from "./permissions.js";
import { DRIZZLE_DB, type Principal } from "./types.js";

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class RefreshTokenDto {
  @IsString()
  refreshToken!: string;
}

@ApiTags("kernel")
@Controller()
export class KernelController {
  constructor(
    private readonly auth: AuthService,
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly loginLimiter: LoginRateLimiter,
  ) {}

  @Public()
  @Post("auth/login")
  @ApiOperation({ summary: "Log in with email + password (rate-limited: 5/min per IP+email)" })
  async login(@Req() req: Request, @Body() dto: LoginDto): Promise<LoginResult> {
    const key = `${req.ip ?? "unknown"}:${dto.email.toLowerCase()}`;
    this.loginLimiter.assertAllowed(key);
    this.loginLimiter.record(key);
    return this.auth.login(dto.email, dto.password);
  }

  @Public()
  @Post("auth/refresh")
  @ApiOperation({ summary: "Rotate a refresh token for a new access + refresh token pair" })
  async refresh(@Body() dto: RefreshTokenDto): Promise<LoginResult> {
    return this.auth.refresh(dto.refreshToken);
  }

  @Public()
  @Post("auth/logout")
  @ApiOperation({ summary: "Revoke a refresh token (idempotent)" })
  async logout(@Body() dto: RefreshTokenDto): Promise<{ success: true }> {
    await this.auth.logout(dto.refreshToken);
    return { success: true };
  }

  @Get("tenants/me")
  @ApiOperation({ summary: "Current tenant profile" })
  async myTenant(@CurrentPrincipal() principal: Principal) {
    if (!principal.tenantId) return null;
    const [tenant] = await this.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, principal.tenantId));
    return tenant ?? null;
  }

  @Get("audit-logs")
  @RequirePermission(PERMISSIONS.platformAuditRead)
  @ApiOperation({ summary: "Audit trail (append-only)" })
  async auditLogs(
    @CurrentPrincipal() principal: Principal,
    @Query("limit") limitRaw?: string,
  ) {
    const tenantId = principal.tenantId;
    if (!tenantId) return [];
    const limit = Math.min(200, Math.max(1, Number(limitRaw ?? "50") || 50));
    return withTenant(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.tenantId, tenantId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit),
    );
  }
}
