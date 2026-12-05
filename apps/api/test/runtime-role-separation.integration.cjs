const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { assertRestrictedApiRole } = require("../dist/database/runtime-role");
const { assertRestrictedWorkerRole } = require("../dist/worker/runtime-role");
const {
  MockCoverageProvider,
} = require("../dist/worker/mock-coverage-provider");
const {
  MockBenefitsProvider,
} = require("../dist/worker/mock-benefits-provider");
const {
  runVerificationWorker,
} = require("../dist/worker/run-verification-worker");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("worker and maintenance roles cannot act as API identities or read credentials", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const roles = [];
  const connections = [];
  t.after(async () => {
    try {
      for (const db of connections) await db.onApplicationShutdown();
      for (const role of roles.reverse()) {
        await admin.query(`DROP ROLE "${role}"`);
      }
    } finally {
      await admin.onApplicationShutdown();
    }
  });

  async function login(groups) {
    const role = "role_probe_" + randomUUID().replaceAll("-", "");
    const password = randomUUID().replaceAll("-", "");
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE ${groups.join(", ")}`,
    );
    roles.push(role);
    const runtimeUrl = new URL(url);
    runtimeUrl.username = role;
    runtimeUrl.password = password;
    const db = new Database(runtimeUrl.toString());
    connections.push(db);
    return db;
  }

  const worker = await login(["clearcheck_worker"]);
  const maintenance = await login(["clearcheck_maintenance"]);
  const mixed = await login(["clearcheck_api", "clearcheck_maintenance"]);
  for (const db of [worker, maintenance, mixed]) {
    await assert.rejects(
      assertRestrictedApiRole(db),
      /restricted database credentials/,
    );
  }
  for (const db of [worker, maintenance]) {
    await assert.rejects(db.query("SELECT * FROM app.users"), {
      code: "42501",
    });
    await assert.rejects(db.query("SELECT * FROM app.sessions"), {
      code: "42501",
    });
    await assert.rejects(db.query("SELECT * FROM app.invitations"), {
      code: "42501",
    });
  }
  await assert.rejects(
    worker.query("SELECT * FROM app.prune_identity_state()"),
    { code: "42501" },
  );
  const api = await login(["clearcheck_api"]);
  await assertRestrictedApiRole(api);
  await assertRestrictedWorkerRole(worker);
  for (const db of [admin, api, maintenance, mixed]) {
    await assert.rejects(
      assertRestrictedWorkerRole(db),
      /restricted database credentials/,
    );
  }
  for (const sql of [
    "SELECT * FROM app.claim_verification()",
    "SELECT * FROM app.claim_benefits_verification()",
    "SELECT * FROM app.recover_verification_leases()",
  ]) {
    await assert.rejects(api.query(sql), { code: "42501" });
  }

  // Exercise the real polling entrypoint with both mock providers and
  // restricted credentials; stop without waiting for the idle timer.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 100);
  try {
    await runVerificationWorker(
      worker,
      new MockCoverageProvider(),
      new MockBenefitsProvider(),
      controller.signal,
    );
    assert.equal(controller.signal.aborted, true);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  await assert.rejects(api.query("SELECT * FROM app.prune_identity_state()"), {
    code: "42501",
  });
});
