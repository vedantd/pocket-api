import { ForbiddenException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { MembershipRole } from "./membership-policy";

// Every team/settings mutation locks the organization first, then memberships.
// This serializes owner invariants and avoids opposing lock order.
export async function lockOrganization(
  client: PoolClient,
  organizationId: string,
): Promise<void> {
  const result = await client.query(
    "SELECT id FROM app.organizations WHERE id = $1 FOR UPDATE",
    [organizationId],
  );
  if (result.rowCount !== 1) throw new ForbiddenException();
}

export async function lockActorRole(
  client: PoolClient,
  organizationId: string,
  actorId: string,
): Promise<MembershipRole> {
  const result = await client.query<{ role: MembershipRole }>(
    "SELECT role FROM app.organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR SHARE",
    [organizationId, actorId],
  );
  const role = result.rows[0]?.role;
  if (!role) throw new ForbiddenException();
  return role;
}
