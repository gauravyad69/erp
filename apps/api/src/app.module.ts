import { Module } from "@nestjs/common";
import { AccountingModule } from "./modules/accounting/accounting.module.js";
import { AssetsModule } from "./modules/assets/assets.module.js";
import { BankingModule } from "./modules/banking/banking.module.js";
import { HrModule } from "./modules/hr/hr.module.js";
import { InventoryModule } from "./modules/inventory/inventory.module.js";
import { DatabaseModule } from "./modules/kernel/database.module.js";
import { KernelModule } from "./modules/kernel/kernel.module.js";
import { MfgModule } from "./modules/mfg/mfg.module.js";
import { PaymentsModule } from "./modules/payments/payments.module.js";
import { PlatformModule } from "./modules/platform/platform.module.js";
import { PurchasingModule } from "./modules/purchasing/purchasing.module.js";
import { SalesModule } from "./modules/sales/sales.module.js";

@Module({
  imports: [
    DatabaseModule,
    KernelModule,
    AccountingModule,
    InventoryModule,
    SalesModule,
    PurchasingModule,
    PaymentsModule,
    HrModule,
    BankingModule,
    AssetsModule,
    MfgModule,
    PlatformModule,
  ],
})
export class AppModule {}
