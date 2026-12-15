import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsEmail, IsString } from "class-validator";
import { desc, eq } from "drizzle-orm";
import { auditLogs, tenants, withTenant, type DbLike } from "@erp/db";
import { AuthService, type LoginResult } from "./auth.service.js";
import { CurrentPrincipal, Public, RequirePermission } from "./decorators.js";
import { PERMISSIONS } from "./permissions.js";
import { DRIZZLE_DB, type Principal } from "./types.js";

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

@ApiTags("kernel")
@Controller()
export class KernelController {
  constructor(
    private readonly auth: AuthService,
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
  ) {}

  @Public()
  @Post("auth/login")
  @ApiOperation({ summary: "Log in with email + password" })
  async login(@Body() dto: LoginDto): Promise<LoginResult> {
    return this.auth.login(dto.email, dto.password);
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
