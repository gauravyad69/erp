import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/accounting.module.js";
import { InventoryModule } from "../inventory/inventory.module.js";
import { MfgController } from "./mfg.controller.js";
import { MfgService } from "./mfg.service.js";

@Module({
  imports: [AccountingModule, InventoryModule],
  controllers: [MfgController],
  providers: [MfgService],
  exports: [MfgService],
})
export class MfgModule {}
