import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import { childEnvironment } from "../src/environment/command.mjs";
import {
  createClient,
  createClinic,
  createPatientPolicy,
} from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  recoverVerificationLeases,
} = require("../../../apps/api/dist/worker/recover-verification-leases.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");

const entry = fileURLToPath(
  new URL("../src/fixtures/crash-worker.mjs", import.meta.url),
);

async function killDuringProviderCall(database) {
  const child = fork(entry, [], {
    execArgv: [],
    env: childEnvironment({
      NODE_ENV: "test",
      WORKER_DATABASE_URL: database.workerUrl,
    }),
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let ended = false;
  const done = new Promise((resolve) => {
    child.once("error", () => resolve({ error: true }));
    child.once("close", (code, signal) => {
      ended = true;
      resolve({ code, signal });
    });
  });
  const entered = new Promise((resolve) => {
    child.once("message", (message) => resolve(message));
  });
  try {
    assert.equal(
      await Promise.race([
        entered,
        done,
        delay(10000, "timeout", { ref: false }),
      ]),
      "provider-entered",
      "Child must enter the synthetic provider after dispatch",
    );
    assert.equal(child.kill("SIGKILL"), true);
    const result = await Promise.race([
      done,
      delay(5000, null, { ref: false }),
    ]);
    assert.equal(result?.signal, "SIGKILL");
  } finally {
    if (!ended) {
      child.kill("SIGKILL");
      await Promise.race([done, delay(5000, null, { ref: false })]);
      assert.ok(ended, "Crash fixture subprocess must terminate");
    }
  }
}

test("CC-RECOVERY-002: process death after provider dispatch is not replayed", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    await client.register();
    const clinic = await createClinic(client);
    const base = "/v1/organizations/" + clinic.id;
    const { patient, policy } = await createPatientPolicy(client, base);
    const response = await client.request(base + "/verifications", {
      method: "POST",
      body: {
        kind: "COVERAGE",
        priority: "NORMAL",
        patientId: patient.id,
        policyId: policy.id,
        serviceDate: "2026-12-05",
        serviceType: "PT",
      },
      expected: 202,
      headers: { "Idempotency-Key": randomUUID() },
    });
    const { id } = await response.json();
    await killDuringProviderCall(context.database);

    const detail = async () =>
      (await client.request(base + "/verifications/" + id)).json();
    assert.equal((await detail()).executionState, "PROCESSING");

    const db = new Database(context.database.workerUrl);
    try {
      const deadline = performance.now() + 65000;
      let recovered = 0;
      while (performance.now() < deadline) {
        const counts = await recoverVerificationLeases(db);
        assert.equal(counts.requeued, 0);
        assert.equal(counts.exhausted, 0);
        recovered += counts.needsReview;
        if (recovered) break;
        await delay(1000);
      }
      assert.equal(recovered, 1, "Dispatched abandoned lease must need review");
      let providerCalls = 0;
      const result = await processNextCoverage(db, {
        name: "MOCK",
        async verify() {
          providerCalls++;
          return { kind: "UNCERTAIN" };
        },
      });
      assert.equal(result, "IDLE");
      assert.equal(
        providerCalls,
        0,
        "Ambiguous dispatched work must not replay",
      );
      const final = await detail();
      assert.equal(final.executionState, "NEEDS_REVIEW");
      assert.equal(final.coverageState, "UNKNOWN");
      assert.equal(final.evidence ?? null, null);
      assert.deepEqual(await recoverVerificationLeases(db), {
        requeued: 0,
        exhausted: 0,
        needsReview: 0,
      });
    } finally {
      await db.onApplicationShutdown();
    }
  });
});
