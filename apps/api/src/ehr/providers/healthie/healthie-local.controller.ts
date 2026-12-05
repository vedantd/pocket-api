import {
  Body,
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SessionGuard } from "../../../auth/session.guard";
import {
  RequirePermission,
  TenantAccessGuard,
} from "../../../organizations/tenant-access.guard";
import type { TenantRequest } from "../../../organizations/tenant-access.guard";
import { HealthieLocalService } from "./healthie-local.service";

@ApiTags("local Healthie sandbox")
@Controller({
  path: "organizations/:organizationId/ehr/healthie",
  version: "1",
})
@UseGuards(SessionGuard, TenantAccessGuard)
export class HealthieLocalController {
  constructor(
    @Inject(HealthieLocalService)
    private readonly service: HealthieLocalService,
  ) {}

  @Get()
  @RequirePermission("organization:manage")
  status(@Req() req: TenantRequest) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.status(req.actor.userId, req.tenant.organizationId);
  }

  @Post("connect")
  @HttpCode(200)
  @RequirePermission("organization:manage")
  connect(@Req() req: TenantRequest, @Body() body: unknown) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    if (
      body !== undefined &&
      (body === null ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).length !== 0)
    ) {
      throw new BadRequestException();
    }
    return this.service.connect(req.actor.userId, req.tenant.organizationId);
  }
}
