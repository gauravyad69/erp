import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/accounting.module.js";
import { InventoryModule } from "../inventory/inventory.module.js";
import { PurchasingController } from "./purchasing.controller.js";
import { PurchasingService } from "./purchasing.service.js";

@Module({
  imports: [AccountingModule, InventoryModule],
  controllers: [PurchasingController],
  providers: [PurchasingService],
  exports: [PurchasingService],
})
export class PurchasingModule {}
