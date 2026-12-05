import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { recordOrganizationAudit } from "../audit/record-audit";
import { Database } from "../database/database";
import type { CreateOrganizationDto } from "./create-organization.dto";

import type { MembershipRole } from "./membership-policy";
import { lockOrganization } from "./organization-lock";

interface OrganizationRow {
  id: string;
  name: string;
  npi: string;
  created_at: Date;
  role: MembershipRole;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  npi: string;
  createdAt: string;
  role: MembershipRole;
}

function summary(row: OrganizationRow): OrganizationSummary {
  return {
    id: row.id,
    name: row.name,
    npi: row.npi,
    createdAt: row.created_at.toISOString(),
    role: row.role,
  };
}

@Injectable()
export class OrganizationsService {
  constructor(@Inject(Database) private readonly db: Database) {}

  async create(
    userId: string,
    input: CreateOrganizationDto,
  ): Promise<OrganizationSummary> {
    return this.db.transaction(async (client) => {
      // Serialize creator quota without granting runtime UPDATE on credentials.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 738021))",
        [userId],
      );
      const actor = await client.query(
        "SELECT id FROM app.users WHERE id = $1 AND email_verified_at IS NOT NULL",
        [userId],
      );
      if (!actor.rowCount) throw new UnauthorizedException();
      const quota = await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM app.organizations WHERE created_by = $1",
        [userId],
      );
      if ((quota.rows[0]?.count ?? 10) >= 10) {
        throw new ConflictException("Workspace creation quota reached");
      }
      const created = await client.query<Omit<OrganizationRow, "role">>(
        `INSERT INTO app.organizations (name, npi, created_by)
         VALUES ($1, $2, $3) RETURNING id, name, npi, created_at`,
        [input.name, input.npi, userId],
      );
      const organization = created.rows[0];
      if (!organization) throw new Error("Organization insert returned no row");
      await client.query(
        `INSERT INTO app.organization_memberships (organization_id, user_id, role)
         VALUES ($1, $2, 'owner')`,
        [organization.id, userId],
      );
      await recordOrganizationAudit(client, {
        organizationId: organization.id,
        actorId: userId,
        action: "ORGANIZATION_CREATED",
        resourceId: organization.id,
      });
      await client.query(
        `INSERT INTO app.clinic_locations (organization_id,id,name,is_default)
         VALUES ($1,$1,'Main location',true)`,
        [organization.id],
      );
      return summary({ ...organization, role: "owner" });
    });
  }

  async list(userId: string): Promise<OrganizationSummary[]> {
    const result = await this.db.query<OrganizationRow>(
      `SELECT o.id, o.name, o.npi, o.created_at, m.role
       FROM app.organization_memberships m
       JOIN app.organizations o ON o.id = m.organization_id
       WHERE m.user_id = $1
       ORDER BY o.created_at, o.id
       LIMIT 200`,
      [userId],
    );
    return result.rows.map(summary);
  }
  async detail(
    userId: string,
    organizationId: string,
  ): Promise<OrganizationSummary> {
    const result = await this.db.query<OrganizationRow>(
      `SELECT o.id, o.name, o.npi, o.created_at, m.role
       FROM app.organizations o JOIN app.organization_memberships m ON m.organization_id = o.id
       WHERE o.id = $1 AND m.user_id = $2`,
      [organizationId, userId],
    );
    const row = result.rows[0];
    if (!row) throw new ForbiddenException();
    return summary(row);
  }

  async rename(
    userId: string,
    organizationId: string,
    name: string,
  ): Promise<OrganizationSummary> {
    // Revalidate the owner membership inside the mutation rather than trusting
    // only the guard's earlier read. Membership updates must lock this same row.
    return this.db.transaction(async (client) => {
      await lockOrganization(client, organizationId);
      const membership = await client.query<{ role: MembershipRole }>(
        `SELECT role FROM app.organization_memberships
         WHERE organization_id = $1 AND user_id = $2 FOR SHARE`,
        [organizationId, userId],
      );
      if (membership.rows[0]?.role !== "owner") throw new ForbiddenException();
      const result = await client.query<Omit<OrganizationRow, "role">>(
        `UPDATE app.organizations SET name = $1 WHERE id = $2
         RETURNING id, name, npi, created_at`,
        [name, organizationId],
      );
      const row = result.rows[0];
      if (!row) throw new ForbiddenException();
      await recordOrganizationAudit(client, {
        organizationId,
        actorId: userId,
        action: "ORGANIZATION_RENAMED",
        resourceId: organizationId,
      });
      return summary({ ...row, role: "owner" });
    });
  }
}
