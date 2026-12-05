import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import { withWorkers } from "../src/environment/worker.mjs";
import {
  createClient,
  createClinic,
  createPatientPolicy,
} from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");

test("CC-WORKER-001: two workers preserve mock outcomes and evidence", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    await client.register();
    const clinic = await createClinic(client);
    const base = `/v1/organizations/${clinic.id}`;
    const cases = [];
    for (const member of ["ACTIVE", "INACTIVE", "UNKNOWN", "UNCERTAIN"]) {
      const { patient, policy } = await createPatientPolicy(
        client,
        base,
        `TEST-${member}`,
      );
      for (const kind of ["COVERAGE", "BENEFITS"]) {
        const response = await client.request(base + "/verifications", {
          method: "POST",
          body: {
            kind,
            priority: "NORMAL",
            patientId: patient.id,
            policyId: policy.id,
            serviceDate: "2026-12-05",
            serviceType: "PT",
          },
          expected: 202,
          headers: { "Idempotency-Key": randomUUID() },
        });
        const check = await response.json();
        const uncertain =
          member === "UNCERTAIN" ||
          (kind === "BENEFITS" && member === "UNKNOWN");
        cases.push({ id: check.id, member, kind, uncertain });
      }
    }

    await withWorkers(context.database, 2, async (assertAlive) => {
      const pending = new Map(cases.map((item) => [item.id, item]));
      const deadline = performance.now() + 45000;
      while (pending.size && performance.now() < deadline) {
        assertAlive();
        for (const item of pending.values()) {
          const response = await client.request(
            base + "/verifications/" + item.id,
          );
          const detail = await response.json();
          if (["QUEUED", "PROCESSING"].includes(detail.executionState)) {
            continue;
          }
          assert.equal(
            detail.executionState,
            item.uncertain ? "NEEDS_REVIEW" : "COMPLETED",
          );
          assert.equal(
            detail.coverageState,
            item.uncertain ? "UNKNOWN" : item.member,
          );
          if (item.uncertain) {
            assert.equal(detail.failureCode, "PROVIDER_UNCERTAIN");
            assert.equal(detail.evidence ?? null, null);
          } else {
            assert.equal(detail.evidence.provider, "MOCK");
          }
          if (item.kind === "BENEFITS" && !item.uncertain) {
            assert.equal(
              detail.benefits.items.length,
              item.member === "ACTIVE" ? 5 : 0,
            );
          }
          pending.delete(item.id);
        }
        if (pending.size) await delay(500);
      }
      assert.equal(
        pending.size,
        0,
        "All mock jobs must reach a terminal state",
      );
    });

    // The owner is used solely for read-only assertions on a fresh DB.
    const db = new Database(context.database.ownerUrl);
    try {
      const result = await db.query(`
        SELECT
          (SELECT count(*)::int FROM app.verifications) AS checks,
          (SELECT count(*)::int FROM app.verification_coverage_evidence) AS evidence,
          (SELECT count(*)::int FROM app.verification_benefit_items) AS items
      `);
      assert.equal(result.rows[0].checks, 8);
      assert.equal(result.rows[0].evidence, 5);
      assert.equal(result.rows[0].items, 5);
    } finally {
      await db.onApplicationShutdown();
    }
  });
});
