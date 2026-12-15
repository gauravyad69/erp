import { Controller, Get, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentPrincipal, Public, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";
import { NotificationsService } from "./notifications.service.js";

@ApiTags("platform")
@Controller()
export class PlatformController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get("notifications")
  @RequirePermission(PERMISSIONS.platformNotificationRead)
  @ApiOperation({ summary: "Notifications generated from domain events (outbox consumers)" })
  listNotifications(
    @CurrentPrincipal() principal: Principal,
    @Query("limit") limit?: string,
  ) {
    if (!principal.tenantId) throw new Error("tenant context required");
    return this.notifications.list(principal.tenantId, Number(limit ?? "50") || 50);
  }
  @Public()
  @Get("health")
  @ApiOperation({ summary: "Liveness/readiness probe" })
  health() {
    return { status: "ok", timestamp: new Date().toISOString() };
  }
}
