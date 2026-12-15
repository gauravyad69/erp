import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthService } from "./auth.service.js";
import { permissionsForRole, type Permission } from "./permissions.js";
import { IDEMPOTENCY_KEY, IS_PUBLIC_KEY, PERMISSION_KEY } from "./decorators.js";
import type { AuthenticatedRequest } from "./types.js";

function header(req: AuthenticatedRequest, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (isPublic) return true;

    const authHeader = header(req, "authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      throw new UnauthorizedException("Missing bearer token");
    }
    const principal = await this.auth.verify(authHeader.slice("Bearer ".length));

    // Tenant resolution: X-Tenant-Id is a hint validated against the memberships
    // in the server-issued token (see docs/specs/tenancy-auth.md).
    const hint = header(req, "x-tenant-id");
    if (hint) {
      const membership = principal.memberships.find((m) => m.tenantId === hint);
      if (!membership) {
        throw new ForbiddenException("Not a member of the requested tenant");
      }
      principal.tenantId = membership.tenantId;
      principal.role = membership.role;
    } else if (principal.memberships.length === 1) {
      const only = principal.memberships[0];
      if (only) {
        principal.tenantId = only.tenantId;
        principal.role = only.role;
      }
    } else if (principal.memberships.length > 1) {
      throw new BadRequestException("X-Tenant-Id header is required");
    }
    if (principal.role) {
      principal.permissions = permissionsForRole(principal.role);
    }
    req.principal = principal;
    return true;
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission>(PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.principal?.permissions.includes(required)) {
      throw new ForbiddenException(`Missing permission: ${required}`);
    }
    return true;
  }
}

@Injectable()
export class IdempotencyRequiredGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(IDEMPOTENCY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!header(req, "idempotency-key")) {
      throw new BadRequestException("Idempotency-Key header is required for this operation");
    }
    return true;
  }
}
