// Operator-only initial bootstrap. Does not run migrations or write Kubernetes Secrets.
import { createHmac, createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const require = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const { Client } = require("pg");

export const roles = Object.freeze([
  { login: "demo_api", group: "clearcheck_api", cap: 16, secret: "api-db" },
  {
    login: "demo_worker",
    group: "clearcheck_worker",
    cap: 24,
    secret: "worker-db",
  },
  {
    login: "demo_scaler",
    group: "clearcheck_scaler",
    cap: 5,
    secret: "scaler-db",
  },
  {
    login: "demo_maintenance",
    group: "clearcheck_maintenance",
    cap: 2,
    secret: "maintenance-db",
  },
]);

export function scramVerifier(password, salt = randomBytes(16)) {
  // Generated credentials are ASCII hex, so SASLprep cannot change them.
  if (!/^[a-f0-9]{64}$/.test(password) || salt.length !== 16) {
    throw new Error("Invalid generated credential");
  }
  const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
  const client = createHmac("sha256", salted).update("Client Key").digest();
  const stored = createHash("sha256").update(client).digest("base64");
  const server = createHmac("sha256", salted)
    .update("Server Key")
    .digest("base64");
  return `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${server}`;
}

export async function createRoles(client, verifiers) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SELECT pg_advisory_xact_lock(1484053948)");
    const check = await client.query(
      `SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
        rolreplication, rolbypassrls FROM pg_roles
        WHERE rolname = ANY($1::text[])`,
      [roles.flatMap(({ login, group }) => [login, group])],
    );
    if (
      check.rows.length !== roles.length ||
      roles.some(({ group }) => {
        const r = check.rows.find((row) => row.rolname === group);
        return (
          !r ||
          r.rolcanlogin ||
          r.rolsuper ||
          r.rolcreatedb ||
          r.rolcreaterole ||
          r.rolreplication ||
          r.rolbypassrls
        );
      })
    )
      throw new Error("Unsafe groups or pre-existing logins");
    for (const { login, group, cap } of roles) {
      const verifier = verifiers[login];
      if (
        !/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/.test(
          verifier,
        )
      ) {
        throw new Error("Invalid verifier");
      }
      // Names and connection limits are compile-time constants; verifier has
      // a strict alphabet. PostgreSQL stores the precomputed SCRAM verifier,
      // not the plaintext password. Treat verifier logs as sensitive too.
      await client.query(
        `CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT ${cap} PASSWORD '${verifier}' IN ROLE ${group}`,
      );
      await client.query(`ALTER ROLE ${login} SET statement_timeout = '5s'`);
    }
    const memberships = await client.query(
      `SELECT r.rolname AS login, g.rolname AS group_name,
        m.admin_option, m.inherit_option
        FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member
        JOIN pg_roles g ON g.oid=m.roleid
        WHERE r.rolname = ANY($1::text[])`,
      [roles.map((r) => r.login)],
    );
    if (
      memberships.rows.length !== roles.length ||
      roles.some(
        ({ login, group }) =>
          !memberships.rows.some(
            (r) =>
              r.login === login &&
              r.group_name === group &&
              r.admin_option === false &&
              r.inherit_option === true,
          ),
      )
    )
      throw new Error("Unexpected runtime membership");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function privateFile(path) {
  const info = await stat(path);
  if (!info.isFile() || (info.mode & 0o077) !== 0)
    throw new Error("Private file required");
  return (await readFile(path, "utf8")).trim();
}

async function main() {
  const [ownerFile, caFile, directory] = process.argv.slice(2);
  if (
    process.argv.length !== 5 ||
    process.env.CLEARCHECK_APPROVE_DB_BOOTSTRAP !== "yes"
  ) {
    throw new Error(
      "Explicit approval and owner URL file, CA file, new output directory required",
    );
  }
  const owner = new URL(await privateFile(ownerFile));
  const expected = process.env.DEMO_RDS_HOST;
  if (
    !expected ||
    !/^[a-z0-9.-]+\.rds\.amazonaws\.com$/.test(expected) ||
    owner.protocol !== "postgresql:" ||
    owner.hostname !== expected ||
    owner.port !== "5432" ||
    owner.pathname !== "/clearcheck_demo" ||
    owner.username !== "clearcheck_owner" ||
    !owner.password ||
    owner.hash ||
    owner.search !== "?sslmode=verify-full"
  ) {
    throw new Error("Unexpected database target");
  }
  const ca = await readFile(caFile, "utf8");
  const output = resolve(directory);
  const client = new Client({
    host: expected,
    port: 5432,
    database: "clearcheck_demo",
    user: owner.username,
    password: decodeURIComponent(owner.password),
    ssl: { ca, rejectUnauthorized: true, servername: expected },
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  await client.connect();
  try {
    const identity = await client.query(
      `SELECT current_database() = 'clearcheck_demo'
      AND current_user = 'clearcheck_owner'
      AND (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid())
      AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='app' AND c.relname='verifications')
      AND to_regprocedure('app.verification_queue_metrics()') IS NOT NULL
      AND to_regprocedure('app.prune_identity_state()') IS NOT NULL AS safe`,
    );
    if (identity.rows[0]?.safe !== true)
      throw new Error("Database identity, TLS or migration check failed");
    // Create private files BEFORE committing roles: on ambiguous failure the
    // operator must retain them, inspect database state, and never blind retry.
    await mkdir(output, { mode: 0o700 });
    const verifiers = {};
    for (const { login, secret } of roles) {
      const password = randomBytes(32).toString("hex");
      verifiers[login] = scramVerifier(password);
      const url = `postgresql://${login}:${password}@${expected}:5432/clearcheck_demo?sslmode=verify-full`;
      await writeFile(resolve(output, secret + ".url"), url, {
        mode: 0o600,
        flag: "wx",
      });
    }
    await createRoles(client, verifiers);
    console.log(
      "Four restricted logins created. Private URL files are ready for operator validation.",
    );
  } finally {
    await client.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch(() => {
    // Never print driver errors, SQL, connection strings, or credentials.
    console.error(
      "Database bootstrap refused or failed. Retain any private output files; inspect target state before retrying.",
    );
    process.exitCode = 1;
  });
}
