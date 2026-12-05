import type { Database } from "../database/database";

export async function assertRestrictedWorkerRole(db: Database): Promise<void> {
  const result = await db.query<{ safe: boolean }>(`
    SELECT NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND pg_has_role(current_user, 'clearcheck_worker', 'USAGE')
      AND NOT pg_has_role(current_user, 'clearcheck_api', 'MEMBER')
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
      AND NOT has_any_column_privilege(current_user, 'app.verifications', 'SELECT')
      AND NOT has_any_column_privilege(current_user, 'app.verification_inputs', 'SELECT')
      AND NOT has_any_column_privilege(current_user, 'app.patients', 'SELECT')
      AND NOT has_any_column_privilege(current_user, 'app.insurance_policies', 'SELECT')
      AND NOT has_any_column_privilege(current_user, 'app.appointments', 'SELECT')
      AND NOT has_any_column_privilege(current_user, 'app.verification_coverage_evidence', 'SELECT')
      AND NOT has_any_column_privilege(current_user, 'app.verification_benefit_items', 'SELECT')
      AND NOT has_any_column_privilege(current_user, 'app.verification_benefit_items', 'INSERT')
      AND NOT has_any_column_privilege(current_user, 'app.verification_benefit_items', 'UPDATE')
      AND NOT has_table_privilege(current_user, 'app.verification_benefit_items', 'DELETE,TRUNCATE')
      AND has_function_privilege(current_user, 'app.claim_benefits_verification()', 'EXECUTE')
      AND has_function_privilege(current_user, 'app.benefits_snapshot_matches_context(uuid,uuid,uuid)', 'EXECUTE')
      AND has_function_privilege(current_user, 'app.begin_benefits_dispatch(uuid,uuid,uuid)', 'EXECUTE')
      AND has_function_privilege(current_user, 'app.complete_benefits_verification(uuid,uuid,uuid,text,text,text,date,date,jsonb)', 'EXECUTE')
      AND has_function_privilege(current_user, 'app.prepare_verification_dispatch(uuid,uuid,uuid,text)', 'EXECUTE')
      AND has_function_privilege(current_user, 'app.claim_verification()', 'EXECUTE')
      AND has_function_privilege(current_user, 'app.coverage_snapshot_matches_context(uuid,uuid,uuid)', 'EXECUTE')
      AND has_function_privilege(current_user, 'app.recover_verification_leases()', 'EXECUTE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_roles privileged
        WHERE (privileged.rolsuper OR privileged.rolbypassrls OR privileged.rolcreaterole OR privileged.rolcreatedb OR privileged.rolreplication)
        AND pg_has_role(current_user, privileged.oid, 'MEMBER')
      ) AS safe
    FROM pg_roles r WHERE r.rolname = current_user
  `);
  if (result.rows[0]?.safe !== true) {
    throw new Error("Worker requires restricted database credentials");
  }
}
