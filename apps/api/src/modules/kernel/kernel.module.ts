import { Global, Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { AuthService } from "./auth.service.js";
import { AuditService } from "./audit.service.js";
import { OutboxService } from "./outbox.service.js";
import { NumberingService } from "./numbering.service.js";
import { LoginRateLimiter } from "./rate-limit.service.js";
import { KernelController } from "./kernel.controller.js";
import { TenantsController } from "./tenants.controller.js";
import { AllExceptionsFilter } from "./error.filter.js";
import { AuthGuard, IdempotencyRequiredGuard, PermissionGuard } from "./guards.js";
import { IdempotencyInterceptor } from "./idempotency.interceptor.js";
import { BigIntInterceptor } from "./bigint.interceptor.js";

@Global()
@Module({
  controllers: [KernelController, TenantsController],
  providers: [
    AuthService,
    AuditService,
    OutboxService,
    NumberingService,
    LoginRateLimiter,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_GUARD, useClass: IdempotencyRequiredGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: BigIntInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
  exports: [AuthService, AuditService, OutboxService, NumberingService, LoginRateLimiter],
})
export class KernelModule {}
