import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AssetsService } from "./assets.service.js";
import { CreateAssetDto, DepreciateDto } from "./dto.js";
import { CurrentPrincipal, RequirePermission } from "../kernel/decorators.js";
import { PERMISSIONS } from "../kernel/permissions.js";
import type { Principal } from "../kernel/types.js";

function tenantOf(principal: Principal): string {
  if (!principal.tenantId) throw new Error("tenant context required");
  return principal.tenantId;
}

@ApiTags("assets")
@Controller("assets")
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post()
  @RequirePermission(PERMISSIONS.assetsAssetManage)
  @ApiOperation({ summary: "Register a fixed asset (optionally post capitalization journal)" })
  create(@CurrentPrincipal() principal: Principal, @Body() dto: CreateAssetDto) {
    return this.assets.createAsset(tenantOf(principal), principal.userId, dto);
  }

  @Get()
  @RequirePermission(PERMISSIONS.assetsAssetRead)
  @ApiOperation({ summary: "List fixed assets with book values" })
  list(@CurrentPrincipal() principal: Principal) {
    return this.assets.listAssets(tenantOf(principal));
  }

  @Get(":id")
  @RequirePermission(PERMISSIONS.assetsAssetRead)
  @ApiOperation({ summary: "Get fixed asset" })
  get(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.assets.getAsset(tenantOf(principal), id);
  }

  @Post(":id/depreciate")
  @RequirePermission(PERMISSIONS.assetsAssetManage)
  @ApiOperation({ summary: "Post straight-line depreciation through a date" })
  depreciate(
    @CurrentPrincipal() principal: Principal,
    @Param("id") id: string,
    @Body() dto: DepreciateDto,
  ) {
    return this.assets.depreciate(tenantOf(principal), principal.userId, id, dto.postingDate);
  }

  @Post(":id/dispose")
  @RequirePermission(PERMISSIONS.assetsAssetManage)
  @ApiOperation({ summary: "Mark asset disposed (write-off via manual journal)" })
  dispose(@CurrentPrincipal() principal: Principal, @Param("id") id: string) {
    return this.assets.dispose(tenantOf(principal), principal.userId, id);
  }
}
