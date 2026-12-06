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
import { HealthieLocalSyncService } from "./healthie-local-sync.service";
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
    @Inject(HealthieLocalSyncService)
    private readonly synchronization: HealthieLocalSyncService,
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
    assertEmptyBody(body);
    return this.service.connect(req.actor.userId, req.tenant.organizationId);
  }

  @Get("sync")
  @RequirePermission("organization:manage")
  syncStatus(@Req() req: TenantRequest) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.synchronization.status(
      req.actor.userId,
      req.tenant.organizationId,
    );
  }

  @Post("mapping-preview")
  @HttpCode(200)
  @RequirePermission("organization:manage")
  mappingPreview(@Req() req: TenantRequest, @Body() body: unknown) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    assertEmptyBody(body);
    return this.synchronization.previewMapping(
      req.actor.userId,
      req.tenant.organizationId,
    );
  }

  @Post("mapping-confirm")
  @HttpCode(200)
  @RequirePermission("organization:manage")
  mappingConfirm(@Req() req: TenantRequest, @Body() body: unknown) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.synchronization.confirmMapping(
      req.actor.userId,
      req.tenant.organizationId,
      body,
    );
  }

  @Post("sync")
  @HttpCode(200)
  @RequirePermission("organization:manage")
  sync(@Req() req: TenantRequest, @Body() body: unknown) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.synchronization.sync(
      req.actor.userId,
      req.tenant.organizationId,
      parseSyncWindow(body),
    );
  }
}

function assertEmptyBody(body: unknown): void {
  if (
    body !== undefined &&
    (body === null ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 0)
  ) {
    throw new BadRequestException();
  }
}

function parseSyncWindow(
  body: unknown,
): { start: string; end: string } | undefined {
  if (
    body === undefined ||
    (body !== null &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      Object.keys(body).length === 0)
  ) {
    return undefined;
  }
  if (
    body === null ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 2
  ) {
    throw new BadRequestException();
  }
  const value = body as Record<string, unknown>;
  if (
    typeof value.start !== "string" ||
    typeof value.end !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value.start) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value.end)
  ) {
    throw new BadRequestException();
  }
  return { start: value.start, end: value.end };
}
