import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import { createClient } from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  TenantDatabase,
} = require("../../../apps/api/dist/database/tenant-database.js");
const {
  confirmHealthieMapping,
} = require("../../../apps/api/dist/ehr/providers/healthie/healthie-mapping-confirmation.js");
const {
  syncHealthieSandbox,
} = require("../../../apps/api/dist/ehr/providers/healthie/healthie-sync.js");
const {
  VerificationsService,
} = require("../../../apps/api/dist/verifications/verifications.service.js");
const {
  selectCoverageProvider,
} = require("../../../apps/api/dist/worker/main.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");
const {
  assertRestrictedWorkerRole,
} = require("../../../apps/api/dist/worker/runtime-role.js");

test("CC-HEALTHIE-STEDI-001: mapped clinical sync reaches real worker and tenant-scoped evidence", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    const outsider = createClient(context);
    await client.register();
    await outsider.register();
    const actor = await (await client.request("/v1/auth/me")).json();
    const clinic = await (
      await client.request("/v1/organizations", {
        method: "POST",
        expected: 201,
        body: { name: "Synthetic combined clinic", npi: "1999999984" },
      })
    ).json();
    const api = new Database(context.database.apiUrl);
    const worker = new Database(context.database.workerUrl);
    const owner = new Database(context.database.ownerUrl);
    const tenant = new TenantDatabase(api);
    const verifications = new VerificationsService(tenant);
    try {
      await assertRestrictedWorkerRole(worker);
      const scope = await tenant.run(
        actor.userId,
        clinic.id,
        "organization:manage",
        async (c) => {
          const connection = await c.query(
            "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'healthie') RETURNING id",
            [clinic.id],
          );
          const connectionId = connection.rows[0].id;
          const externalOrganizationId = "synthetic-staging";
          const credentialReference = randomUUID();
          await c.query(
            `INSERT INTO app.ehr_connection_configurations
               (organization_id,connection_id,provider,environment,external_organization_id,credential_reference)
             VALUES ($1,$2,'healthie','sandbox',$3,$4)`,
            [
              clinic.id,
              connectionId,
              externalOrganizationId,
              credentialReference,
            ],
          );
          return { connectionId, externalOrganizationId, credentialReference };
        },
      );
      const person = {
        firstName: "Jane",
        lastName: "Doe",
        dateOfBirth: "1971-01-01",
      };
      const patient = { externalId: "200", active: true, ...person };
      const revision = "2026-12-01T12:00:00Z";
      const policy = {
        externalId: "300",
        externalPatientId: patient.externalId,
        externalPlanId: "plan-1",
        sourcePayerId: "payer-1",
        sourcePayerName: "Synthetic UHC",
        memberId: "UHC123456",
        groupNumber: null,
        sourceRelationship: "Self",
        subscriberFirstName: person.firstName,
        subscriberLastName: person.lastName,
        subscriberDateOfBirth: person.dateOfBirth,
        sourcePriority: "primary",
        effectiveStart: null,
        effectiveEnd: null,
        sourceUpdatedAt: revision,
      };
      const appointment = {
        externalId: "500",
        externalPatientId: patient.externalId,
        externalTypeId: "type-1",
        scheduledAt: "2026-12-10T15:00:00Z",
        sourceUpdatedAt: revision,
        sourceStatus: null,
        providerConfirmed: true,
        clientConfirmed: true,
      };
      assert.deepEqual(
        await confirmHealthieMapping(
          tenant,
          actor.userId,
          clinic.id,
          scope,
          {
            kind: "BATCH",
            patient,
            policies: [policy],
            appointments: [appointment],
          },
          {
            externalPlanId: policy.externalPlanId,
            sourcePayerId: policy.sourcePayerId,
            eligibilityProvider: "stedi",
            payerId: "87726",
            payerName: "Synthetic UHC",
            externalAppointmentTypeId: appointment.externalTypeId,
            serviceType: "PT",
            timeZone: "America/New_York",
          },
        ),
        { kind: "CONFIRMED" },
      );
      const env = {
        NODE_ENV: "development",
        HEALTHIE_SANDBOX_CONFIRMED: "true",
        HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
        HEALTHIE_SYNTHETIC_ORGANIZATION_ID: scope.externalOrganizationId,
        HEALTHIE_SYNTHETIC_PATIENT_ID: patient.externalId,
        HEALTHIE_LOCAL_HTTP_ENABLED: "true",
        HEALTHIE_LOCAL_SYNC_ENABLED: "true",
        HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "true",
        COVERAGE_PROVIDER: "stedi-sandbox",
        STEDI_SANDBOX_CONFIRMED: "true",
      };
      const sync = (visit) =>
        syncHealthieSandbox(
          tenant,
          actor.userId,
          clinic.id,
          {
            connectionId: scope.connectionId,
            start: "2026-12-05T00:00:00Z",
            end: "2026-12-19T00:00:00Z",
          },
          env,
          async (org, reference) => {
            assert.equal(org, clinic.id);
            assert.equal(reference, scope.credentialReference);
            return { apiKey: "synthetic" };
          },
          verifications,
          new Date("2026-12-05T12:00:00Z"),
          {
            patient: async () => ({
              kind: "READ",
              patient,
              policies: [policy],
            }),
            appointments: async () => ({
              kind: "PAGE",
              appointments: [visit],
              nextCursor: null,
            }),
          },
        );
      const outcomes = [];
      for (const expected of ["COMPLETED", "NEEDS_REVIEW"]) {
        const visit =
          expected === "COMPLETED"
            ? appointment
            : { ...appointment, externalId: "501" };
        assert.deepEqual(await sync(visit), {
          kind: "COMPLETE",
          total: 1,
          imported: 1,
          created: 1,
          review: 0,
        });
        assert.deepEqual(await sync(visit), {
          kind: "COMPLETE",
          total: 1,
          imported: 1,
          created: 0,
          review: 0,
        });
        const jobs = await owner.query(
          `SELECT id FROM app.verifications
           WHERE organization_id = $1 AND execution_state = 'QUEUED'`,
          [clinic.id],
        );
        assert.equal(jobs.rowCount, 1);
        const id = jobs.rows[0].id;
        const reference = "ec_" + randomUUID();
        let calls = 0;
        const selection = selectCoverageProvider(
          {
            NODE_ENV: "development",
            COVERAGE_PROVIDER: "stedi-sandbox",
            STEDI_SANDBOX_CONFIRMED: "true",
            STEDI_API_KEY: "test_synthetic.key",
            WORKER_DATABASE_URL: context.database.workerUrl,
          },
          async (url, options) => {
            calls++;
            assert.equal(
              url,
              "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
            );
            const request = JSON.parse(options.body);
            assert.equal(request.payerId, "87726");
            assert.equal(request.provider.npi, "1999999984");
            assert.equal(request.subscriber.memberId, policy.memberId);
            assert.equal(request.encounter.dates.service.start, "2026-12-10");
            if (expected === "NEEDS_REVIEW") {
              return new Response("synthetic unavailable", { status: 503 });
            }
            return Response.json({
              id: reference,
              payerId: "87726",
              subscriber: {
                memberId: policy.memberId,
                dateOfBirth: person.dateOfBirth,
                name: {
                  person: {
                    firstName: person.firstName,
                    lastName: person.lastName,
                  },
                },
                dates: {
                  eligibility: { start: "2026-01-01", end: "2026-12-31" },
                },
              },
              plans: [
                {
                  benefits: {
                    statuses: [
                      {
                        status: "ACTIVE_COVERAGE",
                        service: { system: "STC", value: "30" },
                      },
                    ],
                  },
                },
              ],
              rawFixtureMarker: "MUST_NOT_PERSIST",
            });
          },
        );
        assert.equal(await processNextCoverage(worker, selection), expected);
        assert.equal(calls, 1);
        const path = "/v1/organizations/" + clinic.id + "/verifications/" + id;
        const detail = await (await client.request(path)).json();
        assert.equal(detail.executionState, expected);
        assert.equal(
          detail.coverageState,
          expected === "COMPLETED" ? "ACTIVE" : "UNKNOWN",
        );
        const evidence = await owner.query(
          `SELECT provider,provider_reference
           FROM app.verification_coverage_evidence
           WHERE organization_id = $1 AND verification_id = $2`,
          [clinic.id, id],
        );
        if (expected === "COMPLETED") {
          assert.equal(detail.evidence.provider, "STEDI");
          assert.equal(detail.evidence.providerReference, undefined);
          assert.deepEqual(evidence.rows, [
            { provider: "STEDI", provider_reference: reference },
          ]);
          assert.ok(!JSON.stringify(detail).includes("MUST_NOT_PERSIST"));
        } else {
          assert.equal(detail.failureCode, "PROVIDER_UNCERTAIN");
          assert.equal(detail.evidence ?? null, null);
          assert.equal(evidence.rowCount, 0);
        }
        await outsider.request(path, { expected: 403 });
        assert.equal(await processNextCoverage(worker, selection), "IDLE");
        assert.equal(calls, 1);
        outcomes.push(id);
      }
      assert.equal(new Set(outcomes).size, 2);
      const audit = await owner.query(
        `SELECT count(*)::int AS count FROM app.audit_events
         WHERE organization_id = $1 AND action = 'VERIFICATION_QUEUED'`,
        [clinic.id],
      );
      assert.equal(audit.rows[0].count, 2);
    } finally {
      await Promise.all([
        api.onApplicationShutdown(),
        worker.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
