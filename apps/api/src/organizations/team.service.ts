import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { recordOrganizationAudit } from "../audit/record-audit";
import { Database } from "../database/database";
import { TenantDatabase } from "../database/tenant-database";
import type { MembershipRole } from "./membership-policy";
import { lockActorRole, lockOrganization } from "./organization-lock";
import { canManageMember } from "./team-policy";

interface MemberRow {
  user_id: string;
  email: string;
  role: MembershipRole;
  created_at: Date;
}

const pageSize = 100;
const member = (row: MemberRow) => ({
  userId: row.user_id,
  email: row.email,
  role: row.role,
  joinedAt: row.created_at.toISOString(),
});

@Injectable()
export class TeamService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async list(actorId: string, organizationId: string, after?: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "team:manage",
      async (client) => {
        const result = await client.query<MemberRow>(
          `SELECT m.user_id,u.email,m.role,m.created_at
         FROM app.organization_memberships m JOIN app.users u ON u.id = m.user_id
         WHERE m.organization_id = $1 AND ($2::uuid IS NULL OR m.user_id > $2::uuid)
         ORDER BY m.user_id LIMIT $3`,
          [organizationId, after ?? null, pageSize + 1],
        );
        const rows = result.rows.slice(0, pageSize);
        return {
          members: rows.map(member),
          nextCursor:
            result.rows.length > pageSize
              ? (rows.at(-1)?.user_id ?? null)
              : null,
        };
      },
    );
  }

  async update(
    actorId: string,
    organizationId: string,
    targetId: string,
    role: MembershipRole,
  ) {
    return this.db.transaction(async (client) => {
      const target = await this.authorizeMutation(
        client,
        actorId,
        organizationId,
        targetId,
        role,
      );
      await this.ensureOwnerRemains(client, organizationId, target.role, role);
      await client.query(
        "UPDATE app.organization_memberships SET role = $1 WHERE organization_id = $2 AND user_id = $3",
        [role, organizationId, targetId],
      );
      // A role change supersedes pending invitations; prevent later replay.
      await this.revokeInvitations(client, organizationId, target.email);
      await recordOrganizationAudit(client, {
        organizationId,
        actorId,
        action: "MEMBER_ROLE_CHANGED",
        resourceId: targetId,
      });
      return member({ ...target, role });
    });
  }

  async remove(
    actorId: string,
    organizationId: string,
    targetId: string,
  ): Promise<void> {
    await this.db.transaction(async (client) => {
      const target = await this.authorizeMutation(
        client,
        actorId,
        organizationId,
        targetId,
        null,
      );
      await this.ensureOwnerRemains(client, organizationId, target.role, null);
      await this.revokeInvitations(client, organizationId, target.email);
      await client.query(
        "DELETE FROM app.organization_memberships WHERE organization_id = $1 AND user_id = $2",
        [organizationId, targetId],
      );
      await recordOrganizationAudit(client, {
        organizationId,
        actorId,
        action: "MEMBER_REMOVED",
        resourceId: targetId,
      });
    });
  }

  private async authorizeMutation(
    client: PoolClient,
    actorId: string,
    organizationId: string,
    targetId: string,
    role: MembershipRole | null,
  ): Promise<MemberRow> {
    await lockOrganization(client, organizationId);
    const actor = await lockActorRole(client, organizationId, actorId);
    if (actor !== "owner" && actor !== "administrator")
      throw new ForbiddenException();
    const result = await client.query<MemberRow>(
      `SELECT m.user_id,u.email,m.role,m.created_at
       FROM app.organization_memberships m JOIN app.users u ON u.id = m.user_id
       WHERE m.organization_id = $1 AND m.user_id = $2 FOR UPDATE OF m`,
      [organizationId, targetId],
    );
    const target = result.rows[0];
    if (!target) throw new NotFoundException();
    if (!canManageMember(actor, target.role, role))
      throw new ForbiddenException();
    return target;
  }

  private async ensureOwnerRemains(
    client: PoolClient,
    organizationId: string,
    current: MembershipRole,
    next: MembershipRole | null,
  ): Promise<void> {
    if (current !== "owner" || next === "owner") return;
    const result = await client.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM app.organization_memberships WHERE organization_id = $1 AND role = 'owner'",
      [organizationId],
    );
    if ((result.rows[0]?.count ?? 0) <= 1) throw new ConflictException();
  }

  private async revokeInvitations(
    client: PoolClient,
    organizationId: string,
    email: string,
  ): Promise<void> {
    await client.query(
      `UPDATE app.invitations SET revoked_at = now()
       WHERE organization_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [organizationId, email],
    );
  }
}
