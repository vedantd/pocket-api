import type { Database } from "./database";

export async function assertRestrictedApiRole(db: Database): Promise<void> {
  const result = await db.query<{ safe: boolean }>(`
    SELECT NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND pg_has_role(current_user, 'clearcheck_api', 'USAGE')
      AND NOT pg_has_role(current_user, 'clearcheck_worker', 'MEMBER')
      AND NOT pg_has_role(current_user, 'clearcheck_maintenance', 'MEMBER')
      AND NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND pg_has_role(current_user, c.relowner, 'MEMBER')
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_namespace n
        WHERE n.nspname = 'app' AND pg_has_role(current_user, n.nspowner, 'MEMBER')
      )
      AND NOT has_schema_privilege(current_user, 'app', 'CREATE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_roles privileged
        WHERE (privileged.rolsuper OR privileged.rolbypassrls OR privileged.rolcreaterole OR privileged.rolcreatedb OR privileged.rolreplication)
        AND pg_has_role(current_user, privileged.oid, 'MEMBER')
      ) AS safe
    FROM pg_roles r WHERE r.rolname = current_user
  `);
  if (result.rows[0]?.safe !== true) {
    throw new Error("Production API requires restricted database credentials");
  }
}
