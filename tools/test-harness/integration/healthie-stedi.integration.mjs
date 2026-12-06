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
          const externalOrganizationId = "451652";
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
      for (const scenario of ["bounded", "unavailable", "start-only"]) {
        const expected = scenario === "bounded" ? "COMPLETED" : "NEEDS_REVIEW";
        const visit =
          scenario === "bounded"
            ? appointment
            : {
                ...appointment,
                externalId: scenario === "unavailable" ? "501" : "503",
              };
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
            if (scenario === "unavailable") {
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
                dates:
                  scenario === "start-only"
                    ? { plan: { start: "2024-01-01" } }
                    : {
                        eligibility: {
                          start: "2026-01-01",
                          end: "2026-12-31",
                        },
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
        const replay = await (await client.request(path)).json();
        assert.deepEqual(replay, detail);
        await outsider.request(path, { expected: 403 });
        assert.equal(await processNextCoverage(worker, selection), "IDLE");
        assert.equal(calls, 1);
        outcomes.push(id);
      }
      assert.equal(new Set(outcomes).size, 3);
      const audit = await owner.query(
        `SELECT count(*)::int AS count FROM app.audit_events
         WHERE organization_id = $1 AND action = 'VERIFICATION_QUEUED'`,
        [clinic.id],
      );
      assert.equal(audit.rows[0].count, 3);

      // A newer direct source observation cannot leave previously imported
      // appointments actionable. Stale observations must not place holds.
      const pending = { ...appointment, externalId: "502" };
      assert.deepEqual(await sync(pending), {
        kind: "COMPLETE",
        total: 1,
        imported: 1,
        created: 1,
        review: 0,
      });
      const queue = await owner.query(
        `SELECT id,appointment_id FROM app.verifications
         WHERE organization_id = $1 AND execution_state = 'QUEUED'`,
        [clinic.id],
      );
      assert.equal(queue.rowCount, 1);
      const { id, appointment_id: appointmentId } = queue.rows[0];
      const base = "/v1/organizations/" + clinic.id;
      const visitPath = base + "/appointments/" + appointmentId;
      const checkPath = base + "/verifications/" + id;
      const stale = {
        ...pending,
        sourceStatus: "Cancelled",
        sourceUpdatedAt: "2026-11-30T12:00:00Z",
      };
      const review = {
        kind: "COMPLETE",
        total: 1,
        imported: 0,
        created: 0,
        review: 1,
      };
      assert.deepEqual(await sync(stale), review);
      assert.equal(
        (await (await client.request(visitPath)).json()).status,
        "scheduled",
      );
      const changed = {
        ...pending,
        scheduledAt: "2026-12-11T15:00:00Z",
        sourceUpdatedAt: "2026-12-02T12:00:00Z",
      };
      assert.deepEqual(await sync(changed), review);
      const held = await (await client.request(visitPath)).json();
      assert.equal(held.status, "needs_review");
      assert.equal(held.revision, 2);
      assert.equal(held.scheduledAt, pending.scheduledAt.replace("Z", ".000Z"));
      assert.deepEqual(await sync(changed), review);
      assert.deepEqual(await sync(pending), review);
      assert.deepEqual(await (await client.request(visitPath)).json(), held);
      await client.request(base + "/verifications", {
        method: "POST",
        expected: 409,
        headers: { "Idempotency-Key": randomUUID() },
        body: {
          appointmentId,
          kind: "COVERAGE",
          priority: "NORMAL",
        },
      });
      let providerCalls = 0;
      assert.equal(
        await processNextCoverage(worker, {
          name: "STEDI",
          async verify() {
            providerCalls++;
            throw new Error("Held appointment reached provider");
          },
        }),
        "NEEDS_REVIEW",
      );
      assert.equal(providerCalls, 0);
      const blocked = await (await client.request(checkPath)).json();
      assert.equal(blocked.failureCode, "CLINICAL_CONTEXT_CHANGED");
      assert.equal(blocked.contextCurrent, false);
      assert.equal(blocked.evidence, null);
      const holds = await owner.query(
        `SELECT count(*)::int AS count FROM app.audit_events
         WHERE organization_id = $1 AND resource_id = $2
           AND action = 'APPOINTMENT_SOURCE_REVIEW_REQUIRED'`,
        [clinic.id, appointmentId],
      );
      assert.equal(holds.rows[0].count, 1);
      const retirePath = visitPath + "/retire-source-review";
      await outsider.request(retirePath, {
        method: "POST",
        expected: 403,
        body: { revision: held.revision },
      });
      await client.request(retirePath, {
        method: "POST",
        expected: 409,
        body: { revision: held.revision - 1 },
      });
      const retired = await (
        await client.request(retirePath, {
          method: "POST",
          body: { revision: held.revision },
        })
      ).json();
      assert.deepEqual(retired, {
        ...held,
        status: "cancelled",
        revision: held.revision + 1,
      });
      await client.request(retirePath, {
        method: "POST",
        expected: 409,
        body: { revision: retired.revision },
      });
      assert.deepEqual(await sync(pending), review);
      assert.deepEqual(await (await client.request(visitPath)).json(), retired);
      assert.deepEqual(await (await client.request(checkPath)).json(), blocked);
      const retiredAudit = await owner.query(
        `SELECT id FROM app.audit_events
         WHERE organization_id = $1 AND resource_id = $2
           AND action = 'APPOINTMENT_CANCELLED'`,
        [clinic.id, appointmentId],
      );
      assert.equal(retiredAudit.rowCount, 1);
      // A completed result must also become historical, without rewriting
      // its evidence or falsely labelling the source appointment cancelled.
      assert.deepEqual(
        await sync({
          ...appointment,
          sourceStatus: "Cancelled",
          sourceUpdatedAt: "2026-12-02T12:00:00Z",
        }),
        review,
      );
      const historical = await (
        await client.request(base + "/verifications/" + outcomes[0])
      ).json();
      assert.equal(historical.contextCurrent, false);
      assert.equal(historical.coverageState, "ACTIVE");
      assert.equal(historical.evidence.provider, "STEDI");
      // Separate source records exercise the exact historical Cigna fixture
      // with a current import clock. No real network calls are made.
      const james = {
        externalId: "6919459",
        active: true,
        firstName: "James",
        lastName: "Jones",
        dateOfBirth: "1991-02-02",
      };
      const cignaPolicy = {
        ...policy,
        externalId: "458640",
        externalPatientId: james.externalId,
        externalPlanId: "528",
        sourcePayerId: "62308",
        sourcePayerName: "CIGNA",
        memberId: "23456789100",
        subscriberFirstName: james.firstName,
        subscriberLastName: james.lastName,
        subscriberDateOfBirth: james.dateOfBirth,
      };
      const cignaVisit = {
        ...appointment,
        externalId: "4319313",
        externalPatientId: james.externalId,
        externalTypeId: "802549",
        scheduledAt: "2024-06-17T16:00:00Z",
        sourceStatus: "Scheduled",
      };
      assert.deepEqual(
        await confirmHealthieMapping(
          tenant,
          actor.userId,
          clinic.id,
          scope,
          {
            kind: "BATCH",
            patient: james,
            policies: [cignaPolicy],
            appointments: [cignaVisit],
          },
          {
            externalPlanId: "528",
            sourcePayerId: "62308",
            eligibilityProvider: "stedi",
            payerId: "62308",
            payerName: "Synthetic Cigna",
            externalAppointmentTypeId: "802549",
            serviceType: "PT",
            timeZone: "America/New_York",
          },
        ),
        { kind: "CONFIRMED" },
      );
      const syncCigna = () =>
        syncHealthieSandbox(
          tenant,
          actor.userId,
          clinic.id,
          {
            connectionId: scope.connectionId,
            start: "2024-06-10T00:00:00Z",
            end: "2024-06-24T00:00:00Z",
          },
          { ...env, HEALTHIE_SYNTHETIC_PATIENT_ID: james.externalId },
          async () => ({ apiKey: "synthetic" }),
          verifications,
          new Date("2026-12-05T12:00:00Z"),
          {
            patient: async () => ({
              kind: "READ",
              patient: james,
              policies: [cignaPolicy],
            }),
            appointments: async () => ({
              kind: "PAGE",
              appointments: [cignaVisit],
              nextCursor: null,
            }),
          },
        );
      assert.deepEqual(await syncCigna(), {
        kind: "COMPLETE",
        total: 1,
        imported: 1,
        created: 1,
        review: 0,
      });
      const cignaJobs = await owner.query(
        `SELECT id FROM app.verifications
          WHERE organization_id = $1 AND execution_state = 'QUEUED'`,
        [clinic.id],
      );
      assert.equal(cignaJobs.rowCount, 1);
      const cignaId = cignaJobs.rows[0].id;
      let cignaCalls = 0;
      const cignaReference = "ec_" + randomUUID();
      const cignaSelection = selectCoverageProvider(
        {
          ...env,
          STEDI_API_KEY: "test_synthetic.key",
          WORKER_DATABASE_URL: context.database.workerUrl,
        },
        async (_url, options) => {
          cignaCalls++;
          const request = JSON.parse(options.body);
          assert.equal(request.payerId, "62308");
          assert.equal(request.subscriber.memberId, "23456789100");
          assert.equal(request.encounter.dates.service.start, "2024-06-17");
          return Response.json({
            id: cignaReference,
            payerId: request.payerId,
            subscriber: {
              ...request.subscriber,
              dates: {
                plan: { start: "2024-01-01", end: "2024-12-31" },
                eligibility: { start: "2023-01-01" },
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
          });
        },
      );
      assert.equal(
        await processNextCoverage(worker, cignaSelection),
        "COMPLETED",
      );
      const cignaPath = base + "/verifications/" + cignaId;
      const cignaDetail = await (await client.request(cignaPath)).json();
      assert.equal(cignaDetail.serviceDate, "2024-06-17");
      assert.equal(cignaDetail.coverageState, "ACTIVE");
      assert.equal(cignaDetail.evidence.provider, "STEDI");
      assert.equal(cignaDetail.contextCurrent, true);
      assert.deepEqual(await syncCigna(), {
        kind: "COMPLETE",
        total: 1,
        imported: 1,
        created: 0,
        review: 0,
      });
      assert.equal(await processNextCoverage(worker, cignaSelection), "IDLE");
      assert.equal(cignaCalls, 1);
      assert.deepEqual(
        await (await client.request(cignaPath)).json(),
        cignaDetail,
      );
      await outsider.request(cignaPath, { expected: 403 });

    } finally {
      await Promise.all([
        api.onApplicationShutdown(),
        worker.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
