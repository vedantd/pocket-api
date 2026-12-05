import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import type {
  MembershipRole,
  Permission,
} from "../organizations/membership-policy";
import { hasPermission } from "../organizations/membership-policy";
import { Database } from "./database";

// Called only inside a transaction on its checked-out client. The membership
// lock serializes permission changes with tenant-owned data mutations.
export async function establishTenant(
  client: PoolClient,
  actorId: string,
  organizationId: string,
  permission: Permission,
): Promise<void> {
  const result = await client.query<{ role: MembershipRole }>(
    `SELECT role FROM app.organization_memberships
     WHERE user_id = $1 AND organization_id = $2 FOR SHARE`,
    [actorId, organizationId],
  );
  const role = result.rows[0]?.role;
  if (!role || !hasPermission(role, permission)) throw new ForbiddenException();
  await client.query("SELECT set_config('app.organization_id', $1, true)", [
    organizationId,
  ]);
}

@Injectable()
export class TenantDatabase {
  constructor(@Inject(Database) private readonly db: Database) {}

  async run<T>(
    actorId: string,
    organizationId: string,
    permission: Permission,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (client) => {
      await establishTenant(client, actorId, organizationId, permission);
      return operation(client);
    });
  }
}
