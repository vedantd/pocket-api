import { Database } from "./database";
import { validateDatabaseUrl } from "../config/database-url";

const batchSize = 500;

export async function sweepIdentity(db: Database) {
  // One bounded statement per table; recheck expiry on concurrent updates.
  // Keep invitation records intact because they underpin abuse counters.
  const challenges = await db.query(
    `DELETE FROM app.registration_challenges WHERE expires_at < now() - interval '1 day' AND token_hash IN (
       SELECT token_hash FROM app.registration_challenges
       WHERE expires_at < now() - interval '1 day'
       ORDER BY expires_at LIMIT $1
     )`,
    [batchSize],
  );
  const sessions = await db.query(
    `DELETE FROM app.sessions WHERE (expires_at < now() - interval '7 days' OR revoked_at < now() - interval '7 days') AND id IN (
       SELECT id FROM app.sessions
       WHERE expires_at < now() - interval '7 days'
          OR revoked_at < now() - interval '7 days'
       ORDER BY expires_at LIMIT $1
     )`,
    [batchSize],
  );
  const counters = await db.query(
    `DELETE FROM app.auth_rate_limits WHERE window_start < now() - interval '1 day' AND (scope,key_hash) IN (
       SELECT scope,key_hash FROM app.auth_rate_limits
       WHERE window_start < now() - interval '1 day'
       ORDER BY window_start LIMIT $1
     )`,
    [batchSize],
  );
  return {
    challenges: challenges.rowCount ?? 0,
    sessions: sessions.rowCount ?? 0,
    counters: counters.rowCount ?? 0,
  };
}

async function run(): Promise<void> {
  const url = process.env.MAINTENANCE_DATABASE_URL;
  if (!url) throw new Error("Maintenance database URL is required");
  const production = process.env.NODE_ENV === "production";
  validateDatabaseUrl(url, production);
  const db = new Database(url);
  try {
    if (production) {
      const result = await db.query<{ safe: boolean }>(`
        SELECT pg_has_role(current_user, 'clearcheck_maintenance', 'USAGE')
          AND NOT pg_has_role(current_user, 'clearcheck_api', 'MEMBER')
          AND NOT pg_has_role(current_user, 'clearcheck_worker', 'MEMBER')
          AND NOT EXISTS (
            SELECT 1 FROM pg_roles r
            WHERE (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
              AND pg_has_role(current_user, r.oid, 'MEMBER')
          )
          AND NOT has_schema_privilege(current_user, 'app', 'CREATE') AS safe
      `);
      if (result.rows[0]?.safe !== true) {
        throw new Error("Restricted maintenance credentials required");
      }
    }
    console.log(JSON.stringify(await sweepIdentity(db)));
  } finally {
    await db.onApplicationShutdown();
  }
}

if (require.main === module) {
  void run().catch(() => {
    console.error("Identity retention sweep failed");
    process.exitCode = 1;
  });
}
