import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/accounting.module.js";
import { HrController } from "./hr.controller.js";
import { HrService } from "./hr.service.js";

@Module({
  imports: [AccountingModule],
  controllers: [HrController],
  providers: [HrService],
  exports: [HrService],
})
export class HrModule {}
