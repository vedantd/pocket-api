import {
  Controller,
  Get,
  Inject,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { IsOptional, IsUUID } from "class-validator";
import { SessionGuard } from "../auth/session.guard";
import { TenantDatabase } from "../database/tenant-database";
import {
  RequirePermission,
  TenantAccessGuard,
} from "../organizations/tenant-access.guard";
import type { TenantRequest } from "../organizations/tenant-access.guard";

export class AuditHistoryQuery {
  @IsOptional()
  @IsUUID("4")
  after?: string;
}

interface AuditRow {
  id: string;
  actor_kind: "USER" | "SYSTEM";
  actor_id: string | null;
  action: string;
  resource_id: string;
  occurred_at: Date;
}

@ApiTags("audit")
@Controller({ path: "organizations/:organizationId/audit", version: "1" })
@UseGuards(SessionGuard, TenantAccessGuard)
export class AuditHistoryController {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  @Get()
  @RequirePermission("audit:read")
  async list(@Req() req: TenantRequest, @Query() query: AuditHistoryQuery) {
    if (!req.actor || !req.tenant) throw new UnauthorizedException();
    return this.tenant.run(
      req.actor.userId,
      req.tenant.organizationId,
      "audit:read",
      async (client) => {
        const result = await client.query<AuditRow>(
          "SELECT * FROM app.read_audit_history($1)",
          [query.after ?? null],
        );
        const rows = result.rows.slice(0, 50);
        return {
          events: rows.map((row) => ({
            id: row.id,
            actorKind: row.actor_kind,
            actorId: row.actor_id,
            action: row.action,
            resourceId: row.resource_id,
            occurredAt: row.occurred_at.toISOString(),
          })),
          nextCursor:
            result.rows.length > 50 ? (rows.at(-1)?.id ?? null) : null,
        };
      },
    );
  }
}
