import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { AuthRateLimit, AuthRateLimitGuard } from "../auth/rate-limit.guard";
import { SessionGuard } from "../auth/session.guard";
import type { AuthRequest } from "../auth/session-http";
import { AcceptInvitationDto, CreateInvitationDto } from "./invitations.dto";
import { InvitationsService } from "./invitations.service";
import { RequirePermission, TenantAccessGuard } from "./tenant-access.guard";
import type { TenantRequest } from "./tenant-access.guard";

@ApiTags("invitations")
@Controller({ version: "1" })
@UseGuards(SessionGuard)
export class InvitationsController {
  constructor(
    @Inject(InvitationsService)
    private readonly invitations: InvitationsService,
  ) {}

  @Post("organizations/:organizationId/invitations")
  @RequirePermission("team:manage")
  @UseGuards(TenantAccessGuard)
  create(@Req() req: TenantRequest, @Body() input: CreateInvitationDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.invitations.create(
      req.actor.userId,
      req.tenant.organizationId,
      input,
    );
  }

  @Post("invitations/accept")
  @HttpCode(200)
  @AuthRateLimit("invitation_accept_ip")
  @UseGuards(AuthRateLimitGuard)
  accept(@Req() req: AuthRequest, @Body() input: AcceptInvitationDto) {
    if (!req.actor) throw new UnauthorizedException();
    return this.invitations.accept(req.actor.userId, input.token);
  }
}
