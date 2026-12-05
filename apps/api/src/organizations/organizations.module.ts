import { Module } from "@nestjs/common";
import { InvitationsController } from "./invitations.controller";
import { InvitationsService } from "./invitations.service";
import { OrganizationsController } from "./organizations.controller";
import { TenantAccessGuard } from "./tenant-access.guard";
import { OrganizationsService } from "./organizations.service";

@Module({
  controllers: [OrganizationsController, InvitationsController],
  providers: [OrganizationsService, TenantAccessGuard, InvitationsService],
  exports: [OrganizationsService, TenantAccessGuard],
})
export class OrganizationsModule {}
