import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionGuard } from "../auth/session.guard";
import type { AuthRequest } from "../auth/session-http";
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
}
