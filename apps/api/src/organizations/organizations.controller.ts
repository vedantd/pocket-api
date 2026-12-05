import {
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionGuard } from "../auth/session.guard";
import type { AuthRequest } from "../auth/session-http";
import { TenantAccessGuard, RequirePermission } from "./tenant-access.guard";
import type { TenantRequest } from "./tenant-access.guard";
import { UpdateOrganizationDto } from "./update-organization.dto";
import { CreateOrganizationDto } from "./create-organization.dto";
import { OrganizationsService } from "./organizations.service";
import type { OrganizationSummary } from "./organizations.service";

@ApiTags("organizations")
@Controller({ path: "organizations", version: "1" })
@UseGuards(SessionGuard)
export class OrganizationsController {
  constructor(
    @Inject(OrganizationsService)
    private readonly organizations: OrganizationsService,
  ) {}

  @Post()
  create(
    @Req() req: AuthRequest,
    @Body() input: CreateOrganizationDto,
  ): Promise<OrganizationSummary> {
    if (!req.actor) throw new UnauthorizedException();
    return this.organizations.create(req.actor.userId, input);
  }

  @Get()
  list(@Req() req: AuthRequest): Promise<OrganizationSummary[]> {
    if (!req.actor) throw new UnauthorizedException();
    return this.organizations.list(req.actor.userId);
  }
  @Get(":organizationId")
  @RequirePermission("organization:read")
  @UseGuards(TenantAccessGuard)
  detail(@Req() req: TenantRequest): Promise<OrganizationSummary> {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.organizations.detail(
      req.actor.userId,
      req.tenant.organizationId,
    );
  }

  @Patch(":organizationId")
  @RequirePermission("organization:manage")
  @UseGuards(TenantAccessGuard)
  update(
    @Req() req: TenantRequest,
    @Body() input: UpdateOrganizationDto,
  ): Promise<OrganizationSummary> {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.organizations.rename(
      req.actor.userId,
      req.tenant.organizationId,
      input.name,
    );
  }
}
