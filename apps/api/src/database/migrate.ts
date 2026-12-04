import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Pool } from "pg";
import { validateDatabaseUrl } from "../config/database-url";

const LOCK_ID = 1484053947;

export class MigrationFailure extends Error {
  constructor(
    readonly category: string,
    readonly filename?: string,
  ) {
    super(category);
  }
}

export function safeMigrationFailure(error: unknown): string {
  if (!(error instanceof MigrationFailure))
    return "Migration failed: DATABASE_OR_FILESYSTEM_ERROR";
  const filename = error.filename;
  const suffix =
    filename && /^\d{4}_[a-z0-9_]+\.sql$/.test(filename)
      ? ` (${filename})`
      : "";
  return `Migration failed: ${error.category}${suffix}`;
}

export async function migrate(
  connectionString: string,
  directory: string,
): Promise<void> {
  try {
    validateDatabaseUrl(
      connectionString,
      process.env.NODE_ENV === "production",
    );
  } catch {
    throw new MigrationFailure("INVALID_DATABASE_URL");
  }
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5000,
    query_timeout: 65000,
    statement_timeout: 60000,
    lock_timeout: 5000,
  });
  try {
    const client = await pool.connect();
    let locked = false;
    let discard = false;
    try {
      const lock = await client.query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_lock($1::bigint) AS acquired",
        [LOCK_ID],
      );
      if (!lock.rows[0]?.acquired) throw new MigrationFailure("LOCK_BUSY");
      locked = true;
      await client.query(`CREATE TABLE IF NOT EXISTS public.clearcheck_schema_migrations (
        name text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      const names = (await readdir(directory))
        .filter((name) => name.endsWith(".sql"))
        .sort();
      if (
        names.length === 0 ||
        names.some((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name))
      ) {
        throw new MigrationFailure("INVALID_DIRECTORY");
      }
      const versions = names.map((name) => name.slice(0, 4));
      if (new Set(versions).size !== versions.length)
        throw new MigrationFailure("DUPLICATE_VERSION");
      const applied = await client.query<{ name: string; checksum: string }>(
        "SELECT name, checksum FROM public.clearcheck_schema_migrations ORDER BY name",
      );
      const checksums = new Map(
        applied.rows.map((row) => [row.name, row.checksum]),
      );
      for (const name of checksums.keys()) {
        if (!names.includes(name))
          throw new MigrationFailure("MISSING_APPLIED_FILE", name);
      }
      const lastApplied = applied.rows.at(-1)?.name;
      const pending: { name: string; sql: string; checksum: string }[] = [];
      for (const name of names) {
        const sql = await readFile(resolve(directory, name), "utf8");
        const checksum = createHash("sha256").update(sql).digest("hex");
        if (checksums.has(name)) {
          if (checksums.get(name) !== checksum)
            throw new MigrationFailure("CHECKSUM_CHANGED", name);
          continue;
        }
        if (lastApplied && name < lastApplied)
          throw new MigrationFailure("OUT_OF_ORDER", name);
        pending.push({ name, sql, checksum });
      }
      for (const { name, sql, checksum } of pending) {
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL lock_timeout = '5s'");
          await client.query("SET LOCAL statement_timeout = '60s'");
          await client.query(sql);
          await client.query(
            "INSERT INTO public.clearcheck_schema_migrations (name, checksum) VALUES ($1, $2)",
            [name, checksum],
          );
          await client.query("COMMIT");
        } catch {
          try {
            await client.query("ROLLBACK");
          } catch {
            discard = true;
          }
          throw new MigrationFailure("SQL_FAILED", name);
        }
      }
    } catch (error) {
      // A client-side timeout may leave an active query or advisory lock.
      // Destroy the dedicated connection instead of trying to reuse it.
      discard = true;
      throw error;
    } finally {
      if (locked && !discard) {
        try {
          await client.query("SELECT pg_advisory_unlock($1::bigint)", [
            LOCK_ID,
          ]);
        } catch {
          discard = true;
        }
      }
      client.release(discard);
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.error("Migration database URL is required");
    process.exitCode = 1;
  } else {
    void migrate(url, resolve(__dirname, "../../migrations")).catch(
      (error: unknown) => {
        console.error(safeMigrationFailure(error));
        process.exitCode = 1;
      },
    );
  }
}
