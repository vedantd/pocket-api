import { Module } from "@nestjs/common";
import { TeamController } from "./team.controller";
import { TeamService } from "./team.service";
import { InvitationsController } from "./invitations.controller";
import { InvitationsService } from "./invitations.service";
import { OrganizationsController } from "./organizations.controller";
import { TenantAccessGuard } from "./tenant-access.guard";
import { OrganizationsService } from "./organizations.service";

@Module({
  controllers: [OrganizationsController, InvitationsController, TeamController],
  providers: [
    OrganizationsService,
    TenantAccessGuard,
    InvitationsService,
    TeamService,
  ],
  exports: [OrganizationsService, TenantAccessGuard],
})
export class OrganizationsModule {}
