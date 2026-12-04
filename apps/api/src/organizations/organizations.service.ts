import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Database } from "../database/database";
import type { CreateOrganizationDto } from "./create-organization.dto";

export type MembershipRole = "owner" | "administrator" | "staff" | "viewer";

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
      // Serialize creation per account, including across API instances.
      const actor = await client.query(
        "SELECT id FROM app.users WHERE id = $1 AND email_verified_at IS NOT NULL FOR NO KEY UPDATE",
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
}
