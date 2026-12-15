import type { Permission, TenantRole } from "./permissions.js";

export interface MembershipClaim {
  tenantId: string;
  role: TenantRole;
}

export interface Principal {
  userId: string;
  email: string;
  /** Resolved tenant (validated membership). Null only for pre-tenant endpoints (login). */
  tenantId: string | null;
  role: TenantRole | null;
  permissions: Permission[];
  memberships: MembershipClaim[];
}

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  principal?: Principal;
  id?: string;
  body?: unknown;
  url?: string;
  method?: string;
}

export const DRIZZLE_DB = "DRIZZLE_DB";
