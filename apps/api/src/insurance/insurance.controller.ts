import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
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
import { CreateInsurancePolicyDto } from "./insurance.dto";
import { InsuranceService } from "./insurance.service";

@ApiTags("insurance")
@Controller({
  path: "organizations/:organizationId/patients/:patientId/policies",
  version: "1",
})
@UseGuards(SessionGuard, TenantAccessGuard)
export class InsuranceController {
  constructor(
    @Inject(InsuranceService) private readonly insurance: InsuranceService,
  ) {}

  @Post()
  @RequirePermission("clinic:write")
  create(
    @Req() req: TenantRequest,
    @Param("patientId", new ParseUUIDPipe({ version: "4" })) patientId: string,
    @Body() input: CreateInsurancePolicyDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.insurance.create(
      req.actor.userId,
      req.tenant.organizationId,
      patientId,
      input,
    );
  }

  @Get()
  @RequirePermission("clinic:read")
  list(
    @Req() req: TenantRequest,
    @Param("patientId", new ParseUUIDPipe({ version: "4" })) patientId: string,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.insurance.list(
      req.actor.userId,
      req.tenant.organizationId,
      patientId,
    );
  }
}
