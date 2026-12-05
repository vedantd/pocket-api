import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import {
  createClient,
  createClinic,
  createPatientPolicy,
} from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  claimVerification,
} = require("../../../apps/api/dist/worker/claim-verification.js");
const {
  beginDispatch,
  completeVerification,
} = require("../../../apps/api/dist/worker/verification-transitions.js");
const {
  recoverVerificationLeases,
} = require("../../../apps/api/dist/worker/recover-verification-leases.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");
const {
  MockCoverageProvider,
} = require("../../../apps/api/dist/worker/mock-coverage-provider.js");

test("CC-RECOVERY-001: expired leases fence stale workers and uncertain dispatches", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    await client.register();
    const clinic = await createClinic(client);
    const base = `/v1/organizations/${clinic.id}`;
    const { patient, policy } = await createPatientPolicy(client, base);
    async function submit(serviceDate) {
      const response = await client.request(base + "/verifications", {
        method: "POST",
        body: {
          kind: "COVERAGE",
          priority: "NORMAL",
          patientId: patient.id,
          policyId: policy.id,
          serviceDate,
          serviceType: "PT",
        },
        expected: 202,
        headers: { "Idempotency-Key": randomUUID() },
      });
      return response.json();
    }
    const db = new Database(context.database.workerUrl);
    try {
      const before = await submit("2026-12-05");
      const abandoned = await claimVerification(db);
      assert.equal(abandoned?.verificationId, before.id);
      const after = await submit("2026-12-06");
      const dispatched = await claimVerification(db);
      assert.equal(dispatched?.verificationId, after.id);
      assert.equal(await beginDispatch(db, dispatched), true);

      // Let the real lease expire. No timestamp manipulation, shared DB
      // mutation or provider call is needed to exercise the recovery fence.
      const latestExpiry = Math.max(
        abandoned.leaseExpiresAt.getTime(),
        dispatched.leaseExpiresAt.getTime(),
      );
      const wait = Math.max(0, latestExpiry - Date.now()) + 1000;
      assert.ok(wait <= 65000, "Unexpected lease duration or clock skew");
      await delay(wait);
      const recovered = await recoverVerificationLeases(db);
      assert.equal(recovered.requeued, 1);
      assert.equal(recovered.needsReview, 1);
      assert.equal(await beginDispatch(db, abandoned), false);
      assert.equal(
        await completeVerification(db, dispatched, {
          coverage: "ACTIVE",
          provider: "MOCK",
          providerReference: dispatched.verificationId,
          effectiveDate: null,
          terminationDate: null,
        }),
        false,
      );
      // Recovery schedules a first retry five seconds in the future.
      // Respect the real backoff instead of rewriting available_at.
      const deadline = performance.now() + 15000;
      let result = "IDLE";
      while (result === "IDLE" && performance.now() < deadline) {
        result = await processNextCoverage(db, new MockCoverageProvider());
        if (result === "IDLE") await delay(250);
      }
      assert.equal(result, "COMPLETED");
      const retried = await (
        await client.request(base + "/verifications/" + before.id)
      ).json();
      assert.equal(retried.executionState, "COMPLETED");
      assert.equal(retried.coverageState, "ACTIVE");
      const uncertain = await (
        await client.request(base + "/verifications/" + after.id)
      ).json();
      assert.equal(uncertain.executionState, "NEEDS_REVIEW");
      assert.equal(uncertain.coverageState, "UNKNOWN");
      assert.equal(uncertain.evidence ?? null, null);
    } finally {
      await db.onApplicationShutdown();
    }
  });
});
