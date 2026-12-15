import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/accounting.module.js";
import { PaymentsModule } from "../payments/payments.module.js";
import { BankingController } from "./banking.controller.js";
import { BankingService } from "./banking.service.js";

@Module({
  imports: [AccountingModule, PaymentsModule],
  controllers: [BankingController],
  providers: [BankingService],
  exports: [BankingService],
})
export class BankingModule {}
