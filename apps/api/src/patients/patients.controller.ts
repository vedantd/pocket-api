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
  CorrectPatientDto,
  CreatePatientDto,
  ListPatientsDto,
  SearchPatientsDto,
} from "./patients.dto";
import { PatientsService } from "./patients.service";

@ApiTags("patients")
@Controller({ path: "organizations/:organizationId/patients", version: "1" })
@UseGuards(SessionGuard, TenantAccessGuard)
export class PatientsController {
  constructor(
    @Inject(PatientsService) private readonly patients: PatientsService,
  ) {}

  @Post()
  @RequirePermission("clinic:write")
  create(@Req() req: TenantRequest, @Body() input: CreatePatientDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.patients.create(
      req.actor.userId,
      req.tenant.organizationId,
      input,
    );
  }

  @Get()
  @RequirePermission("clinic:read")
  list(@Req() req: TenantRequest, @Query() query: ListPatientsDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.patients.list(
      req.actor.userId,
      req.tenant.organizationId,
      query.after,
    );
  }

  // POST keeps sensitive search terms out of URLs and access logs.
  @Post("search")
  @HttpCode(200)
  @RequirePermission("clinic:read")
  search(@Req() req: TenantRequest, @Body() input: SearchPatientsDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.patients.list(
      req.actor.userId,
      req.tenant.organizationId,
      input.after,
      input.query,
    );
  }

  @Post(":patientId/correct")
  @HttpCode(200)
  @RequirePermission("clinic:write")
  correct(
    @Req() req: TenantRequest,
    @Param("patientId", new ParseUUIDPipe({ version: "4" })) patientId: string,
    @Body() input: CorrectPatientDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.patients.correct(
      req.actor.userId,
      req.tenant.organizationId,
      patientId,
      input,
    );
  }

  @Get(":patientId")
  @RequirePermission("clinic:read")
  get(
    @Req() req: TenantRequest,
    @Param("patientId", new ParseUUIDPipe({ version: "4" })) patientId: string,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.patients.get(
      req.actor.userId,
      req.tenant.organizationId,
      patientId,
    );
  }
}
