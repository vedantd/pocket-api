import {
  Controller,
  Get,
  Inject,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionGuard } from "../auth/session.guard";
import {
  RequirePermission,
  TenantAccessGuard,
} from "../organizations/tenant-access.guard";
import type { TenantRequest } from "../organizations/tenant-access.guard";
import { LocationsService } from "./locations.service";

@ApiTags("locations")
@Controller({ path: "organizations/:organizationId/locations", version: "1" })
@UseGuards(SessionGuard, TenantAccessGuard)
export class LocationsController {
  constructor(
    @Inject(LocationsService) private readonly locations: LocationsService,
  ) {}

  @Get()
  @RequirePermission("clinic:read")
  list(@Req() req: TenantRequest) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.locations.list(req.actor.userId, req.tenant.organizationId);
  }
}
