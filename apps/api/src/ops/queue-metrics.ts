import { createServer } from "node:http";
import { Pool } from "pg";
import { validateDatabaseUrl } from "../config/database-url";

const metrics = [
  ["ready_jobs", "Runnable verification jobs"],
  ["delayed_jobs", "Verification jobs awaiting retry backoff"],
  ["processing_jobs", "Verification jobs currently leased"],
  ["expired_leases", "Processing jobs with expired leases"],
  ["oldest_ready_seconds", "Age of oldest runnable verification"],
] as const;

export function renderQueueMetrics(row: Record<string, unknown>): string {
  return metrics
    .map(([key, help]) => {
      const value = row[key];
      if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
        throw new Error("Invalid queue metric");
      }
      const name = "clearcheck_queue_" + key;
      return `# HELP ${name} ${help}\n# TYPE ${name} gauge\n${name} ${value}\n`;
    })
    .join("");
}

export function createMetricsServer(read: () => Promise<string>) {
  // One shared query per concurrent scrape, no stale or invented zero values.
  let pending: Promise<string> | undefined;
  return createServer(async (req, res) => {
    if (req.method !== "GET" || req.url !== "/metrics") {
      res.writeHead(404).end();
      return;
    }
    try {
      pending ??= Promise.resolve()
        .then(read)
        .finally(() => {
          pending = undefined;
        });
      const body = await pending;
      res
        .writeHead(200, {
          "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
          "Cache-Control": "no-store",
        })
        .end(body);
    } catch {
      res.writeHead(503).end();
    }
  });
}

async function main(): Promise<void> {
  const url = process.env.SCALER_DATABASE_URL;
  if (!url) throw new Error("Scaler database URL is required");
  validateDatabaseUrl(url, process.env.NODE_ENV === "production");
  const pool = new Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 2000,
    statement_timeout: 3000,
    query_timeout: 4000,
  });
  pool.on("error", () => {
    console.error("Queue metrics database connection failed");
  });
  try {
    const result = await pool.query<{ safe: boolean }>(`
      SELECT pg_has_role(current_user, 'clearcheck_scaler', 'USAGE')
        AND NOT pg_has_role(current_user, 'clearcheck_api', 'MEMBER')
        AND NOT pg_has_role(current_user, 'clearcheck_worker', 'MEMBER')
        AND NOT pg_has_role(current_user, 'clearcheck_maintenance', 'MEMBER')
        AND NOT EXISTS (
          SELECT 1 FROM pg_roles r
          WHERE (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
            AND pg_has_role(current_user, r.oid, 'MEMBER')
        )
        AND NOT has_schema_privilege(current_user, 'app', 'CREATE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
            AND (has_any_column_privilege(current_user, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
              OR has_table_privilege(current_user, c.oid, 'DELETE,TRUNCATE,TRIGGER'))
        ) AS safe
    `);
    if (result.rows[0]?.safe !== true) {
      throw new Error("Restricted scaler credentials required");
    }
    const server = createMetricsServer(async () => {
      const result = await pool.query(
        "SELECT * FROM app.verification_queue_metrics()",
      );
      if (result.rows.length !== 1) throw new Error("Missing queue metrics");
      return renderQueueMetrics(result.rows[0]);
    });
    server.requestTimeout = 5000;
    server.headersTimeout = 5000;
    server.listen(9091, "0.0.0.0");
    const stop = () => {
      server.close(() => {
        void pool.end();
      });
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  } catch (error) {
    await pool.end();
    throw error;
  }
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Queue metrics exporter startup failed");
    process.exitCode = 1;
  });
}
