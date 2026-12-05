import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  StreamableFile,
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
import { BulkVerificationDto } from "./bulk-verification.dto";
import { submitVerificationBatch } from "./submit-verification-batch";
import {
  ListVerificationsDto,
  SearchVerificationsDto,
  SubmitVerificationDto,
} from "./verifications.dto";
import { VerificationsService } from "./verifications.service";

@ApiTags("verifications")
@Controller({
  path: "organizations/:organizationId/verifications",
  version: "1",
})
@UseGuards(SessionGuard, TenantAccessGuard)
export class VerificationsController {
  constructor(
    @Inject(VerificationsService)
    private readonly verifications: VerificationsService,
  ) {}

  @Get()
  @RequirePermission("clinic:read")
  list(@Req() req: TenantRequest, @Query() filters: ListVerificationsDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.verifications.list(
      req.actor.userId,
      req.tenant.organizationId,
      filters,
    );
  }

  @Post("search")
  @HttpCode(200)
  @RequirePermission("clinic:read")
  search(@Req() req: TenantRequest, @Body() filters: SearchVerificationsDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.verifications.list(
      req.actor.userId,
      req.tenant.organizationId,
      filters,
      filters.searchBy,
      filters.query,
    );
  }

  @Get("metrics")
  @RequirePermission("clinic:read")
  metrics(@Req() req: TenantRequest, @Query() filters: ListVerificationsDto) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.verifications.metrics(
      req.actor.userId,
      req.tenant.organizationId,
      filters,
    );
  }

  @Post("search/metrics")
  @HttpCode(200)
  @RequirePermission("clinic:read")
  searchMetrics(
    @Req() req: TenantRequest,
    @Body() filters: SearchVerificationsDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.verifications.metrics(
      req.actor.userId,
      req.tenant.organizationId,
      filters,
      filters.searchBy,
      filters.query,
    );
  }

  @Post("export")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @RequirePermission("eligibility:export")
  async export(
    @Req() req: TenantRequest,
    @Body() filters: ListVerificationsDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    const result = await this.verifications.exportCsv(
      req.actor.userId,
      req.tenant.organizationId,
      filters,
    );
    return new StreamableFile(Buffer.from(result.csv, "utf8"), {
      type: "text/csv; charset=utf-8",
      disposition: `attachment; filename="verifications-${result.exportId}.csv"`,
    });
  }

  @Post("search/export")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @RequirePermission("eligibility:export")
  async searchExport(
    @Req() req: TenantRequest,
    @Body() filters: SearchVerificationsDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    const result = await this.verifications.exportCsv(
      req.actor.userId,
      req.tenant.organizationId,
      filters,
      filters.searchBy,
      filters.query,
    );
    return new StreamableFile(Buffer.from(result.csv, "utf8"), {
      type: "text/csv; charset=utf-8",
      disposition: `attachment; filename="verifications-${result.exportId}.csv"`,
    });
  }

  @Get(":verificationId")
  @RequirePermission("clinic:read")
  get(
    @Req() req: TenantRequest,
    @Param("verificationId", new ParseUUIDPipe({ version: "4" }))
    verificationId: string,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.verifications.get(
      req.actor.userId,
      req.tenant.organizationId,
      verificationId,
    );
  }

  @Post("bulk")
  @HttpCode(202)
  @RequirePermission("eligibility:submit")
  async bulk(@Req() req: TenantRequest, @Body() input: BulkVerificationDto) {
    const actorId = req.actor?.userId;
    const organizationId = req.tenant?.organizationId;
    if (!actorId || !organizationId) throw new UnauthorizedException();
    const results = await submitVerificationBatch(input.items, (item) =>
      this.verifications.submit(
        actorId,
        organizationId,
        item.idempotencyKey,
        item.input,
      ),
    );
    return { results };
  }

  @Post()
  @HttpCode(202)
  @RequirePermission("eligibility:submit")
  submit(
    @Req() req: TenantRequest,
    @Headers("idempotency-key") key: unknown,
    @Body() input: SubmitVerificationDto,
  ) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    if (
      typeof key !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        key,
      )
    ) {
      throw new BadRequestException("UUID idempotency key required");
    }
    return this.verifications.submit(
      req.actor.userId,
      req.tenant.organizationId,
      key.toLowerCase(),
      input,
    );
  }
}
