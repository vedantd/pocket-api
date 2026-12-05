import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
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
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");
const {
  processNextBenefits,
} = require("../../../apps/api/dist/worker/process-next-benefits.js");
const {
  MockCoverageProvider,
} = require("../../../apps/api/dist/worker/mock-coverage-provider.js");
const {
  MockBenefitsProvider,
} = require("../../../apps/api/dist/worker/mock-benefits-provider.js");

test("CC-STALE-001: changed clinical context blocks dispatch in both queues", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    await client.register();
    const clinic = await createClinic(client);
    const base = "/v1/organizations/" + clinic.id;
    const db = new Database(context.database.workerUrl);
    const owner = new Database(context.database.ownerUrl);
    try {
      for (const kind of ["COVERAGE", "BENEFITS"]) {
        for (const change of ["correct", "disable", "cancel", "reschedule"]) {
          const { patient, policy } = await createPatientPolicy(client, base);
          const appointment = await (
            await client.request(base + "/appointments", {
              method: "POST",
              expected: 201,
              body: {
                patientId: patient.id,
                policyId: policy.id,
                scheduledAt: "2026-12-10T15:00:00Z",
                timeZone: "America/New_York",
                serviceType: "PT",
              },
            })
          ).json();
          const submitted = await (
            await client.request(base + "/verifications", {
              method: "POST",
              expected: 202,
              headers: { "Idempotency-Key": randomUUID() },
              body: {
                appointmentId: appointment.id,
                kind,
                priority: "NORMAL",
              },
            })
          ).json();
          const patientPath = base + "/patients/" + patient.id;
          const visitPath = base + "/appointments/" + appointment.id;
          if (change === "correct") {
            await client.request(patientPath + "/correct", {
              method: "POST",
              body: {
                revision: patient.revision,
                firstName: "Corrected",
                lastName: "Patient",
                dateOfBirth: patient.dateOfBirth,
              },
            });
          } else if (change === "disable") {
            await client.request(
              patientPath + "/policies/" + policy.id + "/disable",
              { method: "POST", expected: 201 },
            );
          } else {
            await client.request(visitPath + "/" + change, {
              method: "POST",
              body:
                change === "cancel"
                  ? { revision: appointment.revision }
                  : {
                      revision: appointment.revision,
                      policyId: policy.id,
                      scheduledAt: "2026-12-11T15:00:00Z",
                      timeZone: "America/New_York",
                    },
            });
          }
          const processor =
            kind === "COVERAGE" ? processNextCoverage : processNextBenefits;
          let calls = 0;
          assert.equal(
            await processor(db, {
              name: "MOCK",
              async verify() {
                calls++;
                throw new Error("Unexpected provider call");
              },
            }),
            "NEEDS_REVIEW",
          );
          assert.equal(calls, 0);
          const detail = await (
            await client.request(base + "/verifications/" + submitted.id)
          ).json();
          assert.equal(detail.executionState, "NEEDS_REVIEW");
          assert.equal(detail.coverageState, "UNKNOWN");
          assert.equal(detail.failureCode, "CLINICAL_CONTEXT_CHANGED");
          assert.equal(detail.evidence, null);
          const row = await owner.query(
            `SELECT dispatch_started_at,lease_token,lease_expires_at
             FROM app.verifications WHERE organization_id = $1 AND id = $2`,
            [clinic.id, submitted.id],
          );
          assert.deepEqual(row.rows, [
            {
              dispatch_started_at: null,
              lease_token: null,
              lease_expires_at: null,
            },
          ]);
          const events = await owner.query(
            `SELECT action FROM app.audit_events
             WHERE organization_id = $1 AND resource_id = $2
             ORDER BY occurred_at,id`,
            [clinic.id, submitted.id],
          );
          assert.deepEqual(
            events.rows.map((event) => event.action),
            [
              "VERIFICATION_QUEUED",
              "VERIFICATION_CLAIMED",
              "VERIFICATION_NEEDS_REVIEW",
            ],
          );
          assert.equal(
            await processor(db, {
              name: "MOCK",
              async verify() {
                calls++;
                throw new Error("Unexpected replay");
              },
            }),
            "IDLE",
          );
          assert.equal(calls, 0);
        }
        const { patient, policy } = await createPatientPolicy(client, base);
        const fresh = await (
          await client.request(base + "/verifications", {
            method: "POST",
            expected: 202,
            headers: { "Idempotency-Key": randomUUID() },
            body: {
              patientId: patient.id,
              policyId: policy.id,
              kind,
              priority: "NORMAL",
              serviceDate: "2026-12-10",
              serviceType: "PT",
            },
          })
        ).json();
        const outcome =
          kind === "COVERAGE"
            ? await processNextCoverage(db, new MockCoverageProvider())
            : await processNextBenefits(db, new MockBenefitsProvider());
        assert.equal(outcome, "COMPLETED");
        const detail = await (
          await client.request(base + "/verifications/" + fresh.id)
        ).json();
        assert.equal(detail.coverageState, "ACTIVE");
        assert.equal(detail.evidence.provider, "MOCK");
        if (kind === "BENEFITS") assert.ok(detail.benefits.items.length > 0);
      }
      await assert.rejects(db.query("SELECT * FROM app.appointments"), {
        code: "42501",
      });
    } finally {
      await Promise.all([
        db.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
