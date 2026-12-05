import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = fileURLToPath(new URL("../../", import.meta.url));
const api = resolve(root, "apps/api");
const web = resolve(root, "apps/web");
const origin = "http://localhost:3000";
const base = "@127.0.0.1:5432/clearcheck";
const migrationUrl =
  "postgresql://clearcheck_local:local_only_not_a_secret" + base;
const apiUrl = "postgresql://clearcheck_dev_api:local_dev_api_only" + base;
const workerUrl =
  "postgresql://clearcheck_dev_worker:local_dev_worker_only" + base;

// Deliberately construct child environments rather than inheriting database
// URLs, provider keys or production configuration from a developer shell.
function environment(overrides = {}) {
  const result = {};
  for (const name of [
    "PATH",
    "HOME",
    "USER",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "SystemRoot",
    "ComSpec",
    "PATHEXT",
  ]) {
    if (process.env[name]) result[name] = process.env[name];
  }
  return { ...result, ...overrides };
}

function command(program, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(program, args, {
      cwd: root,
      env: environment(),
      stdio: "inherit",
      ...options,
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error("Local command failed: " + program));
    });
  });
}

function compose(args, options) {
  return command(
    "docker",
    ["compose", "-f", resolve(root, "compose.yml"), ...args],
    options,
  );
}

async function provisionRoles() {
  // Only create dedicated developer roles when absent. Never reset credentials,
  // remove memberships, truncate tables or change an existing developer's role.
  const sql = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clearcheck_dev_api') THEN
    CREATE ROLE clearcheck_dev_api LOGIN PASSWORD 'local_dev_api_only'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE clearcheck_api;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clearcheck_dev_worker') THEN
    CREATE ROLE clearcheck_dev_worker LOGIN PASSWORD 'local_dev_worker_only'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE clearcheck_worker;
  END IF;
END $$;
`;
  await compose([
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "clearcheck_local",
    "-d",
    "clearcheck",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    sql,
  ]);
}

async function buildApi() {
  await command("npm", ["run", "build", "-w", "@clearcheck/api"]);
}

async function prepareDatabase() {
  await compose(["up", "-d", "--wait"]);
  await buildApi();
  await command(process.execPath, ["dist/database/migrate.js"], {
    cwd: api,
    env: environment({
      NODE_ENV: "development",
      MIGRATION_DATABASE_URL: migrationUrl,
    }),
  });
  await provisionRoles();
  // Reuse the application's own privilege assertions against both logins.
  // Fail rather than silently repair an existing role with unsafe grants.
  await command(
    process.execPath,
    [
      "-e",
      `
    const { Database } = require("./dist/database/database.js");
    const { assertRestrictedApiRole } = require("./dist/database/runtime-role.js");
    const { assertRestrictedWorkerRole } = require("./dist/worker/runtime-role.js");
    (async () => {
      const api = new Database(process.env.DATABASE_URL);
      const worker = new Database(process.env.WORKER_DATABASE_URL);
      try {
        await assertRestrictedApiRole(api);
        await assertRestrictedWorkerRole(worker);
      } finally {
        await Promise.all([api.onApplicationShutdown(), worker.onApplicationShutdown()]);
      }
    })().catch(() => {
      console.error("Local database logins are unavailable or have unsafe privileges");
      process.exitCode = 1;
    });
  `,
    ],
    {
      cwd: api,
      env: environment({
        NODE_ENV: "development",
        DATABASE_URL: apiUrl,
        WORKER_DATABASE_URL: workerUrl,
      }),
    },
  );
}

async function setup() {
  await command("docker", ["compose", "version"]);
  await assertPortFree(3000);
  await assertPortFree(3001);
  await command("npm", ["ci"]);
  await prepareDatabase();
  console.log("Local infrastructure ready. Run npm run dev.");
}

async function assertPortFree(port) {
  const server = createServer();
  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolvePromise);
    });
  } catch {
    throw new Error("Local port already occupied: " + port);
  } finally {
    if (server.listening) await new Promise((done) => server.close(done));
  }
}

async function waitFor(url, children) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (
      children.some(
        (child) => child.exitCode !== null || child.signalCode !== null,
      )
    ) {
      throw new Error("A development service stopped during startup");
    }
    try {
      if (
        (
          await fetch(url, {
            signal: AbortSignal.timeout(1500),
            redirect: "error",
          })
        ).ok
      )
        return;
    } catch {
      // Startup can briefly refuse connections. Retry only a bounded number.
    }
    await delay(500);
  }
  throw new Error("Local service readiness deadline exceeded");
}

async function dev() {
  await assertPortFree(3000);
  await assertPortFree(3001);
  await prepareDatabase();
  const children = [];
  let stopping = false;
  let finish;
  const stopped = new Promise((done) => {
    finish = done;
  });
  function start(args, cwd, env) {
    const child = spawn(process.execPath, args, {
      cwd,
      env: environment(env),
      stdio: "inherit",
    });
    children.push(child);
    child.once("error", () => finish(1));
    child.once("exit", () => {
      if (!stopping) finish(1);
    });
    return child;
  }
  const onSignal = () => finish(0);
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    start(["dist/main.js"], api, {
      NODE_ENV: "development",
      DATABASE_URL: apiUrl,
      APP_ORIGIN: origin,
      HOST: "127.0.0.1",
      PORT: "3001",
      // Pass Google credentials only to the API, never Next.js or the worker.
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? "",
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ?? "",
      ...(process.env.HEALTHIE_LOCAL_HTTP_ENABLED === "true"
        ? {
            HEALTHIE_LOCAL_HTTP_ENABLED: "true",
            HEALTHIE_API_KEY: process.env.HEALTHIE_API_KEY ?? "",
            HEALTHIE_SANDBOX_CONFIRMED:
              process.env.HEALTHIE_SANDBOX_CONFIRMED ?? "",
            HEALTHIE_LOCAL_ORGANIZATION_ID:
              process.env.HEALTHIE_LOCAL_ORGANIZATION_ID ?? "",
            HEALTHIE_LOCAL_CREDENTIAL_REFERENCE:
              process.env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE ?? "",
            ...(process.env.HEALTHIE_LOCAL_SYNC_ENABLED === "true"
              ? {
                  HEALTHIE_LOCAL_SYNC_ENABLED: "true",
                  HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED:
                    process.env.HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED ?? "",
                  COVERAGE_PROVIDER: process.env.COVERAGE_PROVIDER ?? "mock",
                  STEDI_SANDBOX_CONFIRMED:
                    process.env.STEDI_SANDBOX_CONFIRMED ?? "",
                  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED:
                    process.env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED ?? "",
                  HEALTHIE_SYNTHETIC_ORGANIZATION_ID:
                    process.env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID ?? "",
                  HEALTHIE_SYNTHETIC_PATIENT_ID:
                    process.env.HEALTHIE_SYNTHETIC_PATIENT_ID ?? "",
                  HEALTHIE_LOCAL_SYNC_START:
                    process.env.HEALTHIE_LOCAL_SYNC_START ?? "",
                  HEALTHIE_LOCAL_SYNC_END:
                    process.env.HEALTHIE_LOCAL_SYNC_END ?? "",
                }
              : {}),
            ...(process.env.HEALTHIE_AUTHORIZATION_SHARD
              ? {
                  HEALTHIE_AUTHORIZATION_SHARD:
                    process.env.HEALTHIE_AUTHORIZATION_SHARD,
                }
              : {}),
          }
        : {}),
    });
    const interrupted = stopped.then(() => {
      throw new Error("Startup interrupted");
    });
    await Promise.race([
      waitFor("http://127.0.0.1:3001/v1/health/ready", children),
      interrupted,
    ]);
    start(["dist/worker/main.js"], api, {
      NODE_ENV: "development",
      COVERAGE_PROVIDER: process.env.COVERAGE_PROVIDER ?? "mock",
      ...(process.env.COVERAGE_PROVIDER === "stedi-sandbox"
        ? {
            STEDI_API_KEY: process.env.STEDI_API_KEY ?? "",
            STEDI_SANDBOX_CONFIRMED: process.env.STEDI_SANDBOX_CONFIRMED ?? "",
          }
        : {}),
      WORKER_DATABASE_URL: workerUrl,
    });
    start(
      [
        resolve(root, "node_modules/next/dist/bin/next"),
        "dev",
        "-H",
        "127.0.0.1",
        "-p",
        "3000",
      ],
      web,
      {
        NODE_ENV: "development",
        API_INTERNAL_ORIGIN: "http://127.0.0.1:3001",
      },
    );
    await Promise.race([
      waitFor(origin + "/v1/health/ready", children),
      interrupted,
    ]);
    console.log("ClearCheck: " + origin + " | Mailpit: http://localhost:8025");
    console.log(
      process.env.COVERAGE_PROVIDER === "stedi-sandbox"
        ? "Synthetic Stedi sandbox + mock routing. Press Ctrl-C to stop."
        : "Synthetic mock provider. Press Ctrl-C to stop application processes.",
    );
    process.exitCode = await stopped;
  } finally {
    stopping = true;
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    // Stop only children this invocation owns. Leave persistent Compose data
    // and any other developer's processes untouched.
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null || !child.pid)
          return;
        const exited = once(child, "exit");
        child.kill("SIGTERM");
        await Promise.race([exited, delay(3000)]);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
          await exited;
        }
      }),
    );
  }
}

async function main() {
  if (process.platform === "win32")
    throw new Error("Use WSL2 for local development");
  if (Number(process.versions.node.split(".")[0]) !== 22) {
    throw new Error("Use Node 22 from .nvmrc");
  }
  switch (process.argv[2]) {
    case "setup":
      await setup();
      break;
    case "start":
      await dev();
      break;
    case "status":
      await compose(["ps"]);
      break;
    case "stop":
      await compose(["stop"]);
      break;
    default:
      throw new Error("Choose setup, start, status or stop");
  }
}

main().catch((error) => {
  // The errors generated above contain only operation names, not connection
  // strings or arbitrary provider responses.
  console.error(
    error instanceof Error ? error.message : "Local tooling failed",
  );
  process.exitCode = 1;
});
