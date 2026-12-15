import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/accounting.module.js";
import { PurchasingModule } from "../purchasing/purchasing.module.js";
import { SalesModule } from "../sales/sales.module.js";
import { PaymentsController } from "./payments.controller.js";
import { PaymentsService } from "./payments.service.js";

@Module({
  imports: [AccountingModule, SalesModule, PurchasingModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
