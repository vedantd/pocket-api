import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { childEnvironment, command } from "./command.mjs";

const image =
  "postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a";
const apiDirectory = fileURLToPath(
  new URL("../../../../apps/api/", import.meta.url),
);
const database = "clearcheck_harness";
const owner = "harness_owner";
const api = "harness_api";
const worker = "harness_worker";

// Hex credentials are safe in SQL literals and URLs without escaping.
// Every run has unique credentials; no persistent dev account is reused.
export function databaseIdentity() {
  const runId = randomUUID();
  return {
    runId,
    name: "clearcheck-harness-" + runId,
    ownerPassword: randomBytes(24).toString("hex"),
    apiPassword: randomBytes(24).toString("hex"),
    workerPassword: randomBytes(24).toString("hex"),
  };
}

export function parsePort(value) {
  const match = /^127\.0\.0\.1:([0-9]+)$/.exec(value);
  const port = Number(match?.[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Unexpected harness database port binding");
  }
  return port;
}

export async function withPostgres(
  operation,
  { execute = command, sleep = delay } = {},
) {
  const identity = databaseIdentity();
  const docker = (args) => execute("docker", args);
  // Confirm a local Docker endpoint. Never create resources on a remote daemon
  // even if a developer happens to have selected a remote Docker context.
  const endpoint = await docker([
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}",
  ]);
  if (!endpoint.startsWith("unix://")) {
    throw new Error("Harness requires a local Unix-socket Docker context");
  }

  let created = false;
  let result;
  let failure;
  let cleanupFailure;
  try {
    // Docker chooses a free host port atomically; no race with the dev database.
    // The label is checked again before cleanup, including failed startup.
    await docker([
      "create",
      "--name",
      identity.name,
      "--label",
      "clearcheck.harness.run=" + identity.runId,
      "--publish",
      "127.0.0.1::5432",
      "--env",
      "POSTGRES_DB=" + database,
      "--env",
      "POSTGRES_USER=" + owner,
      "--env",
      "POSTGRES_PASSWORD=" + identity.ownerPassword,
      image,
    ]);
    created = true;
    await docker(["start", identity.name]);
    const port = parsePort(await docker(["port", identity.name, "5432/tcp"]));

    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        await docker([
          "exec",
          identity.name,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          owner,
          "-d",
          database,
        ]);
        ready = true;
        break;
      } catch {
        await sleep(500);
      }
    }
    if (!ready) throw new Error("Harness database readiness deadline exceeded");

    const url = (user, password) =>
      "postgresql://" +
      user +
      ":" +
      password +
      "@127.0.0.1:" +
      port +
      "/" +
      database;
    const ownerUrl = url(owner, identity.ownerPassword);
    const apiUrl = url(api, identity.apiPassword);
    const workerUrl = url(worker, identity.workerPassword);

    // Use exactly the same migration entrypoint as the application. The
    // application must have been built first; no runtime code is modified.
    await execute(process.execPath, ["dist/database/migrate.js"], {
      cwd: apiDirectory,
      env: childEnvironment({
        NODE_ENV: "test",
        MIGRATION_DATABASE_URL: ownerUrl,
      }),
    });
    const sql = [
      "CREATE ROLE " +
        api +
        " LOGIN PASSWORD '" +
        identity.apiPassword +
        "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE clearcheck_api;",
      "CREATE ROLE " +
        worker +
        " LOGIN PASSWORD '" +
        identity.workerPassword +
        "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE clearcheck_worker;",
    ].join("\n");
    await docker([
      "exec",
      identity.name,
      "psql",
      "-U",
      owner,
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      sql,
    ]);
    result = await operation({
      ownerUrl,
      apiUrl,
      workerUrl,
      runId: identity.runId,
    });
  } catch (error) {
    failure = error;
  } finally {
    if (created) {
      try {
        const label = await docker([
          "inspect",
          "--format",
          '{{index .Config.Labels "clearcheck.harness.run"}}',
          identity.name,
        ]);
        if (label !== identity.runId) {
          cleanupFailure = new Error(
            "Harness cleanup failed: ownership mismatch",
          );
        } else {
          // Delete only the named, labeled container and anonymous volumes.
          await docker(["rm", "-f", "-v", identity.name]);
        }
      } catch {
        cleanupFailure = new Error(
          `Harness cleanup failed for ${identity.name}`,
        );
      }
    }
  }
  // Never throw inside finally or silently discard an earlier failure.
  if (cleanupFailure && failure) {
    throw new AggregateError(
      [failure, cleanupFailure],
      "Scenario and cleanup failed",
    );
  }
  if (cleanupFailure) throw cleanupFailure;
  if (failure) throw failure;
  return result;
}
