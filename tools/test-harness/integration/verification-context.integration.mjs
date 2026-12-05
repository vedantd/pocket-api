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
  MockCoverageProvider,
} = require("../../../apps/api/dist/worker/mock-coverage-provider.js");

test("completed evidence becomes historical when a local appointment or policy changes", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    await client.register();
    const clinic = await createClinic(client);
    const base = "/v1/organizations/" + clinic.id;
    const worker = new Database(context.database.workerUrl);
    try {
      const provider = new MockCoverageProvider();
      for (const change of ["cancel", "reschedule", "disable"]) {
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
              kind: "COVERAGE",
              priority: "NORMAL",
            },
          })
        ).json();
        assert.equal(await processNextCoverage(worker, provider), "COMPLETED");
        const path = base + "/verifications/" + submitted.id;
        const original = await (await client.request(path)).json();
        assert.equal(original.contextCurrent, true);
        assert.equal(original.coverageState, "ACTIVE");
        if (change === "disable") {
          await client.request(
            base +
              "/patients/" +
              patient.id +
              "/policies/" +
              policy.id +
              "/disable",
            { method: "POST", expected: 201 },
          );
        } else {
          await client.request(
            base + "/appointments/" + appointment.id + "/" + change,
            {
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
            },
          );
        }
        const historical = await (await client.request(path)).json();
        assert.deepEqual(historical, { ...original, contextCurrent: false });
        const list = await (
          await client.request(base + "/verifications")
        ).json();
        const row = list.verifications.find((item) => item.id === submitted.id);
        assert.equal(row.contextCurrent, false);
        assert.equal(row.coverageState, "ACTIVE");
      }
    } finally {
      await worker.onApplicationShutdown();
    }
  });
});
