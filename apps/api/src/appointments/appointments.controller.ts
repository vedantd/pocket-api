import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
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
import {
  CancelAppointmentDto,
  CreateAppointmentDto,
  ListAppointmentsDto,
  RescheduleAppointmentDto,
} from "./appointments.dto";
import { AppointmentsService } from "./appointments.service";

@ApiTags("appointments")
@Controller({
  path: "organizations/:organizationId/appointments",
  version: "1",
})
@UseGuards(SessionGuard, TenantAccessGuard)
export class AppointmentsController {
  constructor(
    @Inject(AppointmentsService)
    private readonly appointments: AppointmentsService,
  ) {}

  @Post()
  @RequirePermission("clinic:write")
  create(@Req() req: TenantRequest, @Body() input: CreateAppointmentDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.appointments.create(
      req.actor.userId,
      req.tenant.organizationId,
      input,
    );
  }

  @Post(":appointmentId/cancel")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  cancel(
    @Req() req: TenantRequest,
    @Param("appointmentId", new ParseUUIDPipe({ version: "4" }))
    appointmentId: string,
    @Body() input: CancelAppointmentDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.appointments.cancel(
      req.actor.userId,
      req.tenant.organizationId,
      appointmentId,
      input.revision,
    );
  }

  @Post(":appointmentId/retire-source-review")
  @HttpCode(200)
  @RequirePermission("organization:manage")
  retireSourceReview(
    @Req() req: TenantRequest,
    @Param("appointmentId", new ParseUUIDPipe({ version: "4" }))
    appointmentId: string,
    @Body() input: CancelAppointmentDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.appointments.retireSourceReview(
      req.actor.userId,
      req.tenant.organizationId,
      appointmentId,
      input.revision,
    );
  }

  @Post(":appointmentId/reschedule")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  reschedule(
    @Req() req: TenantRequest,
    @Param("appointmentId", new ParseUUIDPipe({ version: "4" }))
    appointmentId: string,
    @Body() input: RescheduleAppointmentDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.appointments.reschedule(
      req.actor.userId,
      req.tenant.organizationId,
      appointmentId,
      input,
    );
  }

  @Get()
  @RequirePermission("clinic:read")
  list(@Req() req: TenantRequest, @Query() query: ListAppointmentsDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.appointments.list(
      req.actor.userId,
      req.tenant.organizationId,
      query.after,
      query.serviceDate,
    );
  }

  @Get(":appointmentId")
  @RequirePermission("clinic:read")
  get(
    @Req() req: TenantRequest,
    @Param("appointmentId", new ParseUUIDPipe({ version: "4" }))
    appointmentId: string,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.appointments.get(
      req.actor.userId,
      req.tenant.organizationId,
      appointmentId,
    );
  }
}
