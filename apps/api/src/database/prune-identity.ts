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
    const counts = await pruneIdentity(db);
    console.log(JSON.stringify(counts));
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
