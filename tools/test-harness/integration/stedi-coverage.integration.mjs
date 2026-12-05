import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import { createClient, createClinic } from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  StediCoverageProvider,
} = require("../../../apps/api/dist/worker/stedi-coverage-provider.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");

test("CC-STEDI-001: coverage adapter persists only evidence through restricted worker commands", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    const outsider = createClient(context);
    await client.register();
    await outsider.register();
    const clinic = await createClinic(client);
    const base = "/v1/organizations/" + clinic.id;
    const date = "2026-12-05";
    const member = "SYNTHETIC-STEDI";
    const patient = await (
      await client.request(base + "/patients", {
        method: "POST",
        expected: 201,
        body: {
          firstName: "Synthetic",
          lastName: "Patient",
          dateOfBirth: "1980-01-01",
        },
      })
    ).json();
    const policy = await (
      await client.request(base + "/patients/" + patient.id + "/policies", {
        method: "POST",
        expected: 201,
        body: {
          payerId: "87726",
          payerName: "Synthetic Stedi fixture payer",
          memberId: member,
          relationship: "self",
          priority: 1,
        },
      })
    ).json();
    const db = new Database(context.database.workerUrl);
    const owner = new Database(context.database.ownerUrl);
    try {
      for (const expected of ["COMPLETED", "NEEDS_REVIEW"]) {
        const submitted = await (
          await client.request(base + "/verifications", {
            method: "POST",
            expected: 202,
            headers: { "Idempotency-Key": randomUUID() },
            body: {
              kind: "COVERAGE",
              priority: "NORMAL",
              patientId: patient.id,
              policyId: policy.id,
              serviceDate: date,
            },
          })
        ).json();
        let calls = 0;
        const ref = "ec_" + randomUUID();
        const provider = new StediCoverageProvider(
          "synthetic.key",
          async (url, options) => {
            calls++;
            assert.equal(
              url,
              "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
            );
            assert.equal(JSON.parse(options.body).subscriber.memberId, member);
            if (expected === "NEEDS_REVIEW") {
              return new Response("synthetic failure", { status: 503 });
            }
            return Response.json({
              id: ref,
              payerId: "87726",
              subscriber: {
                memberId: member,
                dateOfBirth: "1980-01-01",
                name: {
                  person: { firstName: "Synthetic", lastName: "Patient" },
                },
                dates: { service: { start: date } },
              },
              plans: [
                {
                  benefits: {
                    statuses: [
                      {
                        service: { system: "STC", value: "30" },
                        status: "ACTIVE_COVERAGE",
                      },
                    ],
                  },
                },
              ],
              internalFixtureField: "MUST_NOT_PERSIST",
            });
          },
        );
        assert.equal(await processNextCoverage(db, provider), expected);
        assert.equal(calls, 1);
        const path = base + "/verifications/" + submitted.id;
        const detail = await (await client.request(path)).json();
        assert.equal(detail.executionState, expected);
        assert.equal(
          detail.coverageState,
          expected === "COMPLETED" ? "ACTIVE" : "UNKNOWN",
        );
        assert.ok(!JSON.stringify(detail).includes("MUST_NOT_PERSIST"));
        if (expected === "COMPLETED") {
          assert.equal(detail.evidence.provider, "STEDI");
          assert.equal(detail.evidence.providerReference, undefined);
          const stored = await owner.query(
            "SELECT provider_reference FROM app.verification_coverage_evidence WHERE organization_id = $1 AND verification_id = $2",
            [clinic.id, submitted.id],
          );
          assert.equal(stored.rows[0]?.provider_reference, ref);
        } else {
          assert.equal(detail.failureCode, "PROVIDER_UNCERTAIN");
          assert.equal(detail.evidence ?? null, null);
        }
        await outsider.request(path, { expected: 403 });
        assert.equal(await processNextCoverage(db, provider), "IDLE");
        assert.equal(calls, 1);
      }
    } finally {
      await Promise.all([
        db.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
