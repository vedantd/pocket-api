import { Module } from "@nestjs/common";
import { OrganizationsController } from "./organizations.controller";
import { TenantAccessGuard } from "./tenant-access.guard";
import { OrganizationsService } from "./organizations.service";

@Module({
  controllers: [OrganizationsController],
  providers: [OrganizationsService, TenantAccessGuard],
  exports: [OrganizationsService, TenantAccessGuard],
})
export class OrganizationsModule {}
