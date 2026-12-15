import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../kernel/decorators.js";

@ApiTags("platform")
@Controller("health")
export class PlatformController {
  @Public()
  @Get()
  @ApiOperation({ summary: "Liveness/readiness probe" })
  health() {
    return { status: "ok", timestamp: new Date().toISOString() };
  }
}
