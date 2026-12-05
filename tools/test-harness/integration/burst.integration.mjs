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

// No configurable destination: withApi owns a fresh loopback API and DB.
// Small deterministic CI case; opt in to the 500-job case locally.
const jobs = Number(process.env.CLEARCHECK_BURST_JOBS ?? "40");
const replicas = Number(process.env.CLEARCHECK_BURST_WORKERS ?? "2");
if (![40, 500].includes(jobs) || ![1, 2, 4, 8].includes(replicas)) {
  throw new Error("Unsupported synthetic benchmark size");
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p) - 1];
}

async function boundedMap(items, concurrency, run) {
  const output = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (next < items.length) {
      const index = next++;
      output[index] = await run(items[index], index);
    }
  });
  // Await all active requests even when one fails, before fixture cleanup.
  const results = await Promise.allSettled(runners);
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return output;
}

test("CC-LOAD-001: two-tenant synthetic burst drains with truthful outcomes", async (t) => {
  await withApi(async (context) => {
    const tenants = [];
    for (let index = 0; index < 2; index++) {
      const client = createClient(context);
      await client.register();
      const clinic = await createClinic(client);
      tenants.push({
        client,
        base: "/v1/organizations/" + clinic.id,
      });
    }
    const members = ["ACTIVE", "INACTIVE", "UNKNOWN", "UNCERTAIN"];
    const fixtures = await boundedMap(
      Array.from({ length: jobs }, (_, index) => index),
      4,
      async (index) => {
        const tenant = tenants[index % 2];
        const member = members[Math.floor(index / 2) % members.length];
        const { patient, policy } = await createPatientPolicy(
          tenant.client,
          tenant.base,
          "TEST-" + member,
        );
        const kind = index % 4 < 2 ? "COVERAGE" : "BENEFITS";
        const uncertain =
          member === "UNCERTAIN" ||
          (kind === "BENEFITS" && member === "UNKNOWN");
        return {
          tenant,
          key: randomUUID(),
          input: {
            kind,
            priority: index % 5 === 0 ? "SAME_DAY" : "NORMAL",
            patientId: patient.id,
            policyId: policy.id,
            serviceDate: "2026-12-05",
            serviceType: "PT",
          },
          execution: uncertain ? "NEEDS_REVIEW" : "COMPLETED",
          coverage: uncertain ? "UNKNOWN" : member,
        };
      },
    );
    async function submit(fixture) {
      return (
        await fixture.tenant.client.request(
          fixture.tenant.base + "/verifications",
          {
            method: "POST",
            body: fixture.input,
            expected: 202,
            headers: { "Idempotency-Key": fixture.key },
          },
        )
      ).json();
    }
    const submissionStart = performance.now();
    const accepted = await boundedMap(fixtures, 8, async (fixture) => {
      const start = performance.now();
      const check = await submit(fixture);
      return { ...fixture, id: check.id, duration: performance.now() - start };
    });
    const submissionMs = performance.now() - submissionStart;
    assert.equal(new Set(accepted.map((item) => item.id)).size, jobs);
    for (const item of accepted.slice(0, 4)) {
      assert.equal((await submit(item)).id, item.id);
    }
    await tenants[1].client.request(
      tenants[1].base + "/verifications/" + accepted[0].id,
      { expected: 404 },
    );

    const db = new Database(context.database.ownerUrl);
    try {
      const count = async () =>
        (
          await db.query(`
            SELECT count(*)::int AS total,
              count(*) FILTER (WHERE execution_state = 'QUEUED')::int AS queued,
              count(*) FILTER (WHERE execution_state = 'PROCESSING')::int AS processing,
              count(*) FILTER (WHERE execution_state = 'COMPLETED')::int AS completed,
              count(*) FILTER (WHERE execution_state = 'NEEDS_REVIEW')::int AS review
            FROM app.verifications
          `)
        ).rows[0];
      assert.equal((await count()).queued, jobs);
      const drainStart = performance.now();
      await withWorkers(context.database, replicas, async (assertAlive) => {
        const deadline = performance.now() + 120_000;
        while (performance.now() < deadline) {
          assertAlive();
          const state = await count();
          if (state.completed + state.review === jobs) return;
          await delay(250);
        }
        assert.fail("Synthetic workload did not drain within deadline");
      });
      const drainMs = performance.now() - drainStart;
      const final = await count();
      assert.equal(final.total, jobs);
      assert.equal(final.queued, 0);
      assert.equal(final.processing, 0);
      const rows = await db.query(`
        SELECT v.id, v.execution_state, v.coverage_state, v.attempt_count,
          (SELECT count(*)::int FROM app.audit_events a
            WHERE a.organization_id = v.organization_id AND a.resource_id = v.id
              AND a.action = 'VERIFICATION_CLAIMED') AS claims
        FROM app.verifications v
      `);
      const expected = new Map(accepted.map((item) => [item.id, item]));
      for (const row of rows.rows) {
        const item = expected.get(row.id);
        assert.ok(item);
        assert.equal(row.execution_state, item.execution);
        assert.equal(row.coverage_state, item.coverage);
        assert.equal(row.attempt_count, 1);
        assert.equal(row.claims, 1);
      }
      // Only aggregate benchmark evidence. No identities or credentials.
      t.diagnostic(
        JSON.stringify({
          jobs,
          replicas,
          submissionMs: Math.round(submissionMs),
          submissionP95Ms: Math.round(
            percentile(
              accepted.map((item) => item.duration),
              0.95,
            ),
          ),
          drainMs: Math.round(drainMs),
          jobsPerSecond: Number((jobs / (drainMs / 1000)).toFixed(2)),
          completed: final.completed,
          needsReview: final.review,
        }),
      );
    } finally {
      await db.onApplicationShutdown();
    }
  });
});
