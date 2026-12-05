import { validateDatabaseUrl } from "../config/database-url";
import { Database } from "./database";

interface Counts {
  sessions: number;
  challenges: number;
  counters: number;
}

export async function pruneIdentity(db: Database): Promise<Counts> {
  const result = await db.query<Counts>(
    "SELECT * FROM app.prune_identity_state()",
  );
  const row = result.rows[0];
  if (!row) throw new Error("Identity maintenance returned no counts");
  return row;
}

async function main(): Promise<void> {
  const url = process.env.MAINTENANCE_DATABASE_URL;
  if (!url) throw new Error("MAINTENANCE_DATABASE_URL is required");
  validateDatabaseUrl(url, process.env.NODE_ENV === "production");
  const db = new Database(url);
  try {
    if (process.env.NODE_ENV === "production") {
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
    const counts = await pruneIdentity(db);
    const oauth = await db.query<{ removed: number }>(
      "SELECT app.prune_oauth_transactions() AS removed",
    );
    console.log(JSON.stringify({ ...counts, oauth: oauth.rows[0]?.removed }));
  } finally {
    await db.onApplicationShutdown();
  }
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Identity maintenance failed");
    process.exitCode = 1;
  });
}
