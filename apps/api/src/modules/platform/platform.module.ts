import { Module } from "@nestjs/common";
import { NotificationsService } from "./notifications.service.js";
import { PlatformController } from "./platform.controller.js";

@Module({
  controllers: [PlatformController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class PlatformModule {}
