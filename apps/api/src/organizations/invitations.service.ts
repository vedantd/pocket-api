import { createHash, randomBytes } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import { recordOrganizationAudit } from "../audit/record-audit";
import { Database } from "../database/database";
import { EmailDelivery } from "../users/email-delivery";
import type { CreateInvitationDto, InvitableRole } from "./invitations.dto";
import type { MembershipRole } from "./membership-policy";
import { lockActorRole, lockOrganization } from "./organization-lock";

interface InvitationRow {
  id: string;
  organization_id: string;
  email: string;
  role: InvitableRole;
  expires_at: Date;
}

const digest = (token: string): Buffer =>
  createHash("sha256").update(token).digest();

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(EmailDelivery) private readonly mail: EmailDelivery,
  ) {}

  async create(
    actorId: string,
    organizationId: string,
    input: CreateInvitationDto,
  ) {
    const token = randomBytes(32).toString("base64url");
    const invitation = await this.db.transaction(async (client) => {
      await lockOrganization(client, organizationId);
      const actorRole = await lockActorRole(client, organizationId, actorId);
      if (
        actorRole !== "owner" &&
        !(actorRole === "administrator" && input.role !== "administrator")
      ) {
        throw new ForbiddenException();
      }
      // Organization, creator, recipient: consistent lock order. Different
      // advisory namespaces prevent cross-purpose lock inversions.
      await client.query("SELECT pg_advisory_xact_lock(738022, hashtext($1))", [
        actorId,
      ]);
      await client.query("SELECT pg_advisory_xact_lock(738023, hashtext($1))", [
        input.email,
      ]);
      const counts = await client.query<{
        total: number;
        recipient: number;
        creator: number;
      }>(
        `SELECT
          (SELECT count(*)::int FROM app.invitations
           WHERE organization_id = $1 AND created_at > now() - interval '1 day') AS total,
          (SELECT count(*)::int FROM app.invitations
           WHERE email = $2 AND created_at > now() - interval '1 hour') AS recipient,
          (SELECT count(*)::int FROM app.invitations
           WHERE created_by = $3 AND created_at > now() - interval '1 day') AS creator`,
        [organizationId, input.email, actorId],
      );
      const count = counts.rows[0];
      if (
        !count ||
        count.total >= 50 ||
        count.recipient >= 3 ||
        count.creator >= 100
      ) {
        throw new HttpException(
          "Invitation rate exceeded",
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await client.query(
        `UPDATE app.invitations SET revoked_at = now()
         WHERE organization_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
        [organizationId, input.email],
      );
      const result = await client.query<InvitationRow>(
        `INSERT INTO app.invitations (organization_id,email,role,token_hash,created_by,expires_at)
         VALUES ($1,$2,$3,$4,$5,now() + interval '48 hours')
         RETURNING id,organization_id,email,role,expires_at`,
        [organizationId, input.email, input.role, digest(token), actorId],
      );
      const row = result.rows[0];
      if (!row) throw new Error("Invitation insert returned no row");
      await recordOrganizationAudit(client, {
        organizationId,
        actorId,
        action: "INVITATION_CREATED",
        resourceId: row.id,
      });
      return row;
    });
    const delivered = await this.mail.sendToken(
      invitation.email,
      "invitation",
      token,
    );
    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expires_at.toISOString(),
      delivered,
    };
  }

  async accept(
    actorId: string,
    token: string,
  ): Promise<{ organizationId: string; role: MembershipRole }> {
    const tokenHash = digest(token);
    return this.db.transaction(async (client) => {
      // Initial lookup is non-locking; acquire the organization lock before
      // re-reading and consuming the invitation to preserve lock ordering.
      const lookup = await client.query<{ organization_id: string }>(
        "SELECT organization_id FROM app.invitations WHERE token_hash = $1",
        [tokenHash],
      );
      const organizationId = lookup.rows[0]?.organization_id;
      if (!organizationId) throw new BadRequestException();
      await lockOrganization(client, organizationId);
      const result = await client.query<InvitationRow>(
        `UPDATE app.invitations i SET accepted_at = clock_timestamp(), accepted_by = $2
         FROM app.users u
         WHERE i.token_hash = $1 AND i.organization_id = $3
           AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp()
           AND u.id = $2 AND u.email_verified_at IS NOT NULL AND u.email = i.email
         RETURNING i.id,i.organization_id,i.email,i.role,i.expires_at`,
        [tokenHash, actorId, organizationId],
      );
      const invitation = result.rows[0];
      if (!invitation) throw new BadRequestException();
      // Existing members must never be silently upgraded by an invitation.
      await client.query(
        `INSERT INTO app.organization_memberships (organization_id,user_id,role)
         VALUES ($1,$2,$3) ON CONFLICT (organization_id,user_id) DO NOTHING`,
        [organizationId, actorId, invitation.role],
      );
      const role = await lockActorRole(client, organizationId, actorId);
      await recordOrganizationAudit(client, {
        organizationId,
        actorId,
        action: "INVITATION_ACCEPTED",
        resourceId: invitation.id,
      });
      return { organizationId, role };
    });
  }
}
