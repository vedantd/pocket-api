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
import { SessionGuard } from "../auth/session.guard";
import {
  RequirePermission,
  TenantAccessGuard,
} from "../organizations/tenant-access.guard";
import type { TenantRequest } from "../organizations/tenant-access.guard";
import { DemoSyncDto } from "./ehr-demo.dto";
import { EhrDemoService } from "./ehr-demo.service";

@ApiTags("synthetic EHR")
@Controller({ path: "organizations/:organizationId/ehr/demo", version: "1" })
@UseGuards(SessionGuard, TenantAccessGuard)
export class EhrDemoController {
  constructor(
    @Inject(EhrDemoService) private readonly demo: EhrDemoService,
  ) {}

  @Post("sync")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  sync(@Req() req: TenantRequest, @Body() input: DemoSyncDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.demo.sync(
      req.actor.userId,
      req.tenant.organizationId,
      input.serviceDate,
    );
  }
}
