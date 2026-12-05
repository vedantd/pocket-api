import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withPostgres } from "../src/environment/postgres.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  assertRestrictedApiRole,
} = require("../../../apps/api/dist/database/runtime-role.js");
const {
  assertRestrictedWorkerRole,
} = require("../../../apps/api/dist/worker/runtime-role.js");

test("CC-DB-001: restricted roles pass and privileged roles fail closed", async () => {
  await withPostgres(async ({ ownerUrl, apiUrl, workerUrl }) => {
    const owner = new Database(ownerUrl);
    const api = new Database(apiUrl);
    const worker = new Database(workerUrl);
    try {
      await assertRestrictedApiRole(api);
      await assertRestrictedWorkerRole(worker);
      await assert.rejects(assertRestrictedApiRole(owner));
      await assert.rejects(assertRestrictedWorkerRole(owner));
      await assert.rejects(assertRestrictedApiRole(worker));
      await assert.rejects(assertRestrictedWorkerRole(api));

      // These grants are made only against the harness-owned database.
      // Exercise the actual startup guard, not a reimplementation.
      await owner.query("ALTER ROLE harness_api BYPASSRLS");
      await assert.rejects(assertRestrictedApiRole(api));
      await owner.query("ALTER ROLE harness_api NOBYPASSRLS");
      await assertRestrictedApiRole(api);

      await owner.query("GRANT SELECT ON app.verifications TO harness_worker");
      await assert.rejects(assertRestrictedWorkerRole(worker));
      await owner.query(
        "REVOKE SELECT ON app.verifications FROM harness_worker",
      );
      await assertRestrictedWorkerRole(worker);
    } finally {
      await Promise.all([
        owner.onApplicationShutdown(),
        api.onApplicationShutdown(),
        worker.onApplicationShutdown(),
      ]);
    }
  });
});
