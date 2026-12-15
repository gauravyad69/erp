import { SetMetadata, createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Permission } from "./permissions.js";
import type { Principal } from "./types.js";

export const IS_PUBLIC_KEY = "isPublic";
export const PERMISSION_KEY = "requiredPermission";
export const IDEMPOTENCY_KEY = "requireIdempotency";

export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_PUBLIC_KEY, true);

export const RequirePermission = (permission: Permission): MethodDecorator =>
  SetMetadata(PERMISSION_KEY, permission);

export const RequireIdempotency = (): MethodDecorator =>
  SetMetadata(IDEMPOTENCY_KEY, true);

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Principal => {
    const req = ctx.switchToHttp().getRequest<{ principal: Principal }>();
    return req.principal;
  },
);
