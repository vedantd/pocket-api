import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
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
import {
  IntakeBookDto,
  IntakeCaptureDto,
  IntakePrepareDto,
  IntakeSummaryDto,
  IntakeWindowDto,
} from "./healthie-intake.dto";
import { HealthieIntakeService } from "./healthie-intake.service";

@ApiTags("local synthetic intake")
@Controller({
  path: "organizations/:organizationId/ehr/healthie/intake",
  version: "1",
})
@UseGuards(SessionGuard, TenantAccessGuard)
export class HealthieIntakeController {
  constructor(
    @Inject(HealthieIntakeService)
    private readonly service: HealthieIntakeService,
  ) {}

  @Get()
  @RequirePermission("clinic:write")
  readiness(@Req() req: TenantRequest) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.readiness(req.actor.userId, req.tenant.organizationId);
  }

  @Get("appointments/:appointmentId")
  @RequirePermission("clinic:write")
  status(
    @Req() req: TenantRequest,
    @Param("appointmentId", new ParseUUIDPipe({ version: "4" }))
    appointmentId: string,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.status(
      req.actor.userId,
      req.tenant.organizationId,
      appointmentId,
    );
  }

  @Post("slots")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  slots(@Req() req: TenantRequest, @Body() input: IntakeWindowDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.slots(
      req.actor.userId,
      req.tenant.organizationId,
      input,
    );
  }

  @Post("capture")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  capture(@Req() req: TenantRequest, @Body() input: IntakeCaptureDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.capture(
      req.actor.userId,
      req.tenant.organizationId,
      input,
    );
  }

  @Post("prepare")
  @HttpCode(200)
  @RequirePermission("eligibility:submit")
  prepare(@Req() req: TenantRequest, @Body() input: IntakePrepareDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.prepare(
      req.actor.userId,
      req.tenant.organizationId,
      input.appointmentId,
    );
  }

  @Post("book")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  book(@Req() req: TenantRequest, @Body() input: IntakeBookDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.book(
      req.actor.userId,
      req.tenant.organizationId,
      input,
    );
  }

  @Post("summary")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  summary(@Req() req: TenantRequest, @Body() input: IntakeSummaryDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.service.summary(
      req.actor.userId,
      req.tenant.organizationId,
      input.verificationId,
    );
  }
}
