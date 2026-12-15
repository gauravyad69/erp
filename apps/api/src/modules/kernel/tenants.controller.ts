import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post } from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import bcrypt from "bcryptjs";
import { IsEnum, IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { and, count, eq, sql } from "drizzle-orm";
import { memberships, tenants, users, withTenant, type DbLike } from "@erp/db";
import { DomainError } from "@erp/core";
import { AuditService } from "./audit.service.js";
import { CurrentPrincipal, RequirePermission } from "./decorators.js";
import { PERMISSIONS, type TenantRole } from "./permissions.js";
import { DRIZZLE_DB, type Principal } from "./types.js";

export class CreateTenantDto {
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsString()
  @Matches(/^[a-z0-9-]+$/, { message: "slug must be lowercase letters, digits, hyphens" })
  @MaxLength(64)
  slug!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  baseCurrency?: string;

  @IsOptional()
  @IsString()
  timezone?: string;
}

const ROLES: TenantRole[] = ["owner", "admin", "accountant", "sales", "hr", "viewer"];

export class AddMemberDto {
  @IsString()
  email!: string;

  @IsEnum(ROLES)
  role!: TenantRole;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  password?: string;
}

export class UpdateMemberRoleDto {
  @IsEnum(ROLES)
  role!: TenantRole;
}

function assertSameTenant(principal: Principal, tenantId: string): void {
  if (!principal.tenantId || principal.tenantId !== tenantId) {
    throw new ForbiddenException("Tenant mismatch");
  }
}

/**
 * Tenant provisioning + membership administration (kernel).
 * New memberships take effect on the affected user's next login/refresh
 * (JWT membership claims are refreshed server-side at token renewal).
 */
@ApiTags("kernel")
@Controller()
export class TenantsController {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DbLike,
    private readonly audit: AuditService,
  ) {}

  @Post("tenants")
  @ApiOperation({ summary: "Provision a new tenant; caller becomes owner (effective on re-login/refresh)" })
  async createTenant(@CurrentPrincipal() principal: Principal, @Body() dto: CreateTenantDto) {
    const db = this.db as import("@erp/db").Db;
    return db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({
          name: dto.name,
          slug: dto.slug,
          baseCurrency: (dto.baseCurrency ?? "USD").toUpperCase(),
          timezone: dto.timezone ?? "UTC",
        })
        .returning()
        .catch(() => {
          throw new DomainError("CONFLICT", `Tenant slug ${dto.slug} already exists`);
        });
      if (!tenant) throw new Error("tenant insert failed");
      await tx.execute(sql`select set_config('app.tenant_id', ${tenant.id}, true)`);
      await tx.insert(memberships).values({ tenantId: tenant.id, userId: principal.userId, role: "owner" });
      await this.audit.record(tx, {
        tenantId: tenant.id,
        actorUserId: principal.userId,
        action: "tenant.created",
        entityType: "tenant",
        entityId: tenant.id,
        after: { slug: tenant.slug, name: tenant.name },
      });
      return tenant;
    });
  }

  @Get("tenants/:tenantId/members")
  @RequirePermission(PERMISSIONS.tenantMemberManage)
  @ApiOperation({ summary: "List tenant members" })
  async listMembers(
    @CurrentPrincipal() principal: Principal,
    @Param("tenantId") tenantId: string,
  ) {
    assertSameTenant(principal, tenantId);
    return withTenant(this.db, tenantId, async (tx) => {
      const rows = await tx
        .select({
          userId: users.id,
          email: users.email,
          name: users.name,
          role: memberships.role,
          createdAt: memberships.createdAt,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.tenantId, tenantId));
      return rows;
    });
  }

  @Post("tenants/:tenantId/members")
  @RequirePermission(PERMISSIONS.tenantMemberManage)
  @ApiOperation({ summary: "Add a member by email (creates the user when new; password required then)" })
  async addMember(
    @CurrentPrincipal() principal: Principal,
    @Param("tenantId") tenantId: string,
    @Body() dto: AddMemberDto,
  ) {
    assertSameTenant(principal, tenantId);
    let [user] = await this.db.select().from(users).where(eq(users.email, dto.email));
    if (!user) {
      if (!dto.password) {
        throw new DomainError("VALIDATION", "password is required when inviting a new user");
      }
      const passwordHash = await bcrypt.hash(dto.password, 10);
      [user] = await this.db
        .insert(users)
        .values({ email: dto.email, name: dto.name ?? dto.email, passwordHash })
        .returning();
    }
    if (!user) throw new Error("user insert failed");
    return withTenant(this.db, tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, user!.id)));
      if (existing) throw new DomainError("CONFLICT", "User is already a member of this tenant");
      await tx.insert(memberships).values({ tenantId, userId: user!.id, role: dto.role });
      await this.audit.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        action: "tenant.member.added",
        entityType: "membership",
        entityId: user!.id,
        after: { email: dto.email, role: dto.role },
      });
      return { userId: user!.id, email: user!.email, name: user!.name, role: dto.role };
    });
  }

  private async loadMembership(tx: import("@erp/db").Tx, tenantId: string, userId: string) {
    const [row] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)));
    if (!row) throw new DomainError("NOT_FOUND", "Membership not found");
    return row;
  }

  private async ownerCount(tx: import("@erp/db").Tx, tenantId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, "owner")));
    return row?.value ?? 0;
  }

  @Patch("tenants/:tenantId/members/:userId")
  @RequirePermission(PERMISSIONS.tenantMemberManage)
  @ApiOperation({ summary: "Change a member role (last owner cannot be demoted)" })
  async updateRole(
    @CurrentPrincipal() principal: Principal,
    @Param("tenantId") tenantId: string,
    @Param("userId") userId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    assertSameTenant(principal, tenantId);
    return withTenant(this.db, tenantId, async (tx) => {
      const before = await this.loadMembership(tx, tenantId, userId);
      if (before.role === "owner" && dto.role !== "owner" && (await this.ownerCount(tx, tenantId)) <= 1) {
        throw new DomainError("CONFLICT", "Cannot demote the last owner of a tenant");
      }
      const [row] = await tx
        .update(memberships)
        .set({ role: dto.role })
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
        .returning();
      await this.audit.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        action: "tenant.member.role_changed",
        entityType: "membership",
        entityId: userId,
        before: { role: before.role },
        after: { role: dto.role },
      });
      return row;
    });
  }

  @Delete("tenants/:tenantId/members/:userId")
  @RequirePermission(PERMISSIONS.tenantMemberManage)
  @ApiOperation({ summary: "Remove a member (last owner cannot be removed)" })
  async removeMember(
    @CurrentPrincipal() principal: Principal,
    @Param("tenantId") tenantId: string,
    @Param("userId") userId: string,
  ) {
    assertSameTenant(principal, tenantId);
    await withTenant(this.db, tenantId, async (tx) => {
      const before = await this.loadMembership(tx, tenantId, userId);
      if (before.role === "owner" && (await this.ownerCount(tx, tenantId)) <= 1) {
        throw new DomainError("CONFLICT", "Cannot remove the last owner of a tenant");
      }
      await tx
        .delete(memberships)
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)));
      await this.audit.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        action: "tenant.member.removed",
        entityType: "membership",
        entityId: userId,
        before: { role: before.role },
      });
    });
    return { success: true as const };
  }
}
