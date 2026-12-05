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
  MockCoverageProvider,
} = require("../../../apps/api/dist/worker/mock-coverage-provider.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");
const {
  assertRestrictedWorkerRole,
} = require("../../../apps/api/dist/worker/runtime-role.js");

test("CC-HEALTHIE-CLINICAL-001: source patient and policy holds stop linked and ad hoc checks", async () => {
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
        body: { name: "Synthetic clinical review", npi: "1999999984" },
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
        memberId: "TEST-ACTIVE",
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
            eligibilityProvider: "mock",
            payerId: "MOCK",
            payerName: "Synthetic payer",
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
      const sync = (
        visits,
        observedPatient = patient,
        observedPolicy = policy,
      ) =>
        syncHealthieSandbox(
          tenant,
          actor.userId,
          clinic.id,
          {
            connectionId: scope.connectionId,
            start: "2026-12-05T00:00:00Z",
            end: "2026-12-19T00:00:00Z",
          },
          { ...env, HEALTHIE_SYNTHETIC_PATIENT_ID: observedPatient.externalId },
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
              patient: observedPatient,
              policies: [observedPolicy],
            }),
            appointments: async () => ({
              kind: "PAGE",
              appointments: visits,
              nextCursor: null,
            }),
          },
        );
      const review = { kind: "REVIEW", reason: "SOURCE_CLINICAL_REVIEW" };
      const base = "/v1/organizations/" + clinic.id;
      const provider = new MockCoverageProvider();
      for (const target of ["policy", "patient"]) {
        const suffix = target === "policy" ? "1" : "2";
        const person = { ...patient, externalId: "patient-" + suffix };
        const insurance = {
          ...policy,
          externalId: "policy-" + suffix,
          externalPatientId: person.externalId,
        };
        const visit = {
          ...appointment,
          externalId: "visit-" + suffix,
          externalPatientId: person.externalId,
        };
        assert.deepEqual(await sync([visit], person, insurance), {
          kind: "COMPLETE",
          total: 1,
          imported: 1,
          created: 1,
          review: 0,
        });
        assert.equal(await processNextCoverage(worker, provider), "COMPLETED");
        const links = await owner.query(
          `SELECT v.id,v.patient_id,v.policy_id,v.appointment_id
           FROM app.verifications v JOIN app.ehr_resource_links l
             ON l.organization_id = v.organization_id AND l.appointment_id = v.appointment_id
           WHERE v.organization_id = $1 AND l.external_id = $2`,
          [clinic.id, visit.externalId],
        );
        const ids = links.rows[0];
        const body = {
          patientId: ids.patient_id,
          policyId: ids.policy_id,
          kind: "COVERAGE",
          priority: "NORMAL",
          serviceDate: "2026-12-10",
          serviceType: "PT",
        };
        const submit = (expected) =>
          client.request(base + "/verifications", {
            method: "POST",
            expected,
            headers: { "Idempotency-Key": randomUUID() },
            body,
          });
        const queued = await (await submit(202)).json();
        const patientPath = base + "/patients/" + ids.patient_id;
        if (target === "policy") {
          const stale = {
            ...insurance,
            memberId: "STALE",
            sourceUpdatedAt: "2026-11-30T12:00:00Z",
          };
          assert.equal((await sync([], person, stale)).kind, "COMPLETE");
          const before = await (
            await client.request(patientPath + "/policies")
          ).json();
          assert.equal(before.policies[0].sourceReviewRequired, undefined);
          const changed = {
            ...insurance,
            memberId: "CHANGED",
            sourceUpdatedAt: "2026-12-02T12:00:00Z",
          };
          assert.deepEqual(await sync([], person, changed), review);
          const after = await (
            await client.request(patientPath + "/policies")
          ).json();
          assert.equal(after.policies[0].sourceReviewRequired, true);
          assert.equal(
            after.policies[0].maskedMemberId,
            before.policies[0].maskedMemberId,
          );
          assert.equal(after.policies[0].enabled, true);
          assert.deepEqual(await sync([], person, changed), review);
        } else {
          assert.deepEqual(
            await sync([], { ...person, active: false }, insurance),
            review,
          );
          const after = await (await client.request(patientPath)).json();
          assert.equal(after.sourceReviewRequired, true);
          assert.equal(after.firstName, person.firstName);
          assert.deepEqual(
            await sync([], { ...person, active: false }, insurance),
            review,
          );
        }
        // A later apparently healthy read cannot silently clear the hold.
        assert.deepEqual(await sync([visit], person, insurance), review);
        await submit(409);
        let calls = 0;
        assert.equal(
          await processNextCoverage(worker, {
            name: "MOCK",
            async verify() {
              calls++;
              throw new Error("Held context reached provider");
            },
          }),
          "NEEDS_REVIEW",
        );
        assert.equal(calls, 0);
        const detail = await (
          await client.request(base + "/verifications/" + queued.id)
        ).json();
        assert.equal(detail.failureCode, "CLINICAL_CONTEXT_CHANGED");
        assert.equal(detail.contextCurrent, false);
        assert.equal(detail.evidence, null);
        const historical = await (
          await client.request(base + "/verifications/" + ids.id)
        ).json();
        assert.equal(historical.contextCurrent, false);
        assert.equal(historical.coverageState, "ACTIVE");
        assert.equal(historical.evidence.provider, "MOCK");
        await outsider.request(patientPath, { expected: 403 });
        const event =
          target === "policy"
            ? "INSURANCE_SOURCE_REVIEW_REQUIRED"
            : "PATIENT_SOURCE_REVIEW_REQUIRED";
        const audit = await owner.query(
          "SELECT id FROM app.audit_events WHERE organization_id = $1 AND action = $2 AND resource_id = $3",
          [
            clinic.id,
            event,
            target === "policy" ? ids.policy_id : ids.patient_id,
          ],
        );
        assert.equal(audit.rowCount, 1);
      }
    } finally {
      await Promise.all([
        api.onApplicationShutdown(),
        worker.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
