import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionGuard } from "../auth/session.guard";
import { ListMembersDto, UpdateMembershipDto } from "./team.dto";
import { TeamService } from "./team.service";
import { RequirePermission, TenantAccessGuard } from "./tenant-access.guard";
import type { TenantRequest } from "./tenant-access.guard";

@ApiTags("team")
@Controller({ path: "organizations/:organizationId/members", version: "1" })
@UseGuards(SessionGuard, TenantAccessGuard)
export class TeamController {
  constructor(@Inject(TeamService) private readonly team: TeamService) {}

  @Get()
  @RequirePermission("team:manage")
  list(@Req() req: TenantRequest, @Query() query: ListMembersDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.team.list(
      req.actor.userId,
      req.tenant.organizationId,
      query.after,
    );
  }

  @Patch(":userId")
  @RequirePermission("team:manage")
  update(
    @Req() req: TenantRequest,
    @Param("userId", new ParseUUIDPipe({ version: "4" })) targetId: string,
    @Body() input: UpdateMembershipDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.team.update(
      req.actor.userId,
      req.tenant.organizationId,
      targetId,
      input.role,
    );
  }

  @Delete(":userId")
  @HttpCode(204)
  @RequirePermission("team:manage")
  remove(
    @Req() req: TenantRequest,
    @Param("userId", new ParseUUIDPipe({ version: "4" })) targetId: string,
  ): Promise<void> {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.team.remove(
      req.actor.userId,
      req.tenant.organizationId,
      targetId,
    );
  }
}
