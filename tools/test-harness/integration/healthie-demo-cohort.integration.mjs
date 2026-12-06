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
  VerificationsService,
} = require("../../../apps/api/dist/verifications/verifications.service.js");
const {
  syncHealthieDemoCohort,
} = require("../../../apps/api/dist/ehr/providers/healthie/healthie-demo-sync.js");
const {
  HealthieOperationStore,
} = require("../../../apps/api/dist/ehr/providers/healthie/healthie-operation-store.js");
const {
  MockCoverageProvider,
} = require("../../../apps/api/dist/worker/mock-coverage-provider.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");

function fixture(index, memberId) {
  const patient = {
    externalId: "patient-" + index,
    active: true,
    firstName: "Demo",
    lastName: "Patient " + index,
    dateOfBirth: "1990-01-01",
  };
  const revision = "2026-12-01T12:00:00Z";
  return {
    kind: "BATCH",
    patient,
    policies: [
      {
        externalId: "policy-" + index,
        externalPatientId: patient.externalId,
        externalPlanId: index % 2 ? "plan-a" : "plan-b",
        sourcePayerId: index % 2 ? "payer-a" : "payer-b",
        sourcePayerName: "Demo payer",
        memberId,
        groupNumber: null,
        sourceRelationship: "Self",
        subscriberFirstName: patient.firstName,
        subscriberLastName: patient.lastName,
        subscriberDateOfBirth: patient.dateOfBirth,
        sourcePriority: "primary",
        effectiveStart: null,
        effectiveEnd: null,
        sourceUpdatedAt: revision,
      },
    ],
    appointments: [
      {
        externalId: "visit-" + index,
        externalPatientId: patient.externalId,
        externalTypeId: "type-1",
        scheduledAt: "2026-12-10T15:00:00Z",
        sourceUpdatedAt: revision,
        sourceStatus: null,
        providerConfirmed: true,
        clientConfirmed: true,
      },
    ],
  };
}

test("demo cohort queues multiple patients, independently verifies and replays", async () => {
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
        body: { name: "Demo cohort clinic", npi: "1999999984" },
      })
    ).json();
    const api = new Database(context.database.apiUrl);
    const worker = new Database(context.database.workerUrl);
    const owner = new Database(context.database.ownerUrl);
    const tenant = new TenantDatabase(api);
    try {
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
          const externalOrganizationId = "demo-org";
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
      const operations = new HealthieOperationStore(tenant);
      const verifications = new VerificationsService(tenant);
      const batches = [
        fixture(1, "TEST-ACTIVE"),
        fixture(2, "TEST-INACTIVE"),
        fixture(3, "TEST-UNCERTAIN"),
        fixture(4, "unapproved-member"),
      ];
      const sync = async () => {
        const token = await operations.acquireRead(
          actor.userId,
          clinic.id,
          scope,
        );
        assert.ok(token);
        try {
          return await syncHealthieDemoCohort(
            tenant,
            actor.userId,
            clinic.id,
            scope,
            {
              expectedOrganizationId: scope.externalOrganizationId,
              groupId: "demo-group",
              start: "2026-12-06T00:00:00Z",
              end: "2026-12-20T00:00:00Z",
            },
            {
              appointmentTypeId: "type-1",
              serviceType: "PT",
              timeZone: "America/New_York",
            },
            async () => ({ apiKey: "synthetic" }),
            verifications,
            operations.fence(clinic.id, scope, token),
            new Date("2026-12-05T12:00:00Z"),
            async () => ({ kind: "COHORT", batches }),
          );
        } finally {
          await operations.release(actor.userId, clinic.id, scope, token);
        }
      };
      assert.deepEqual(await sync(), {
        kind: "COMPLETE",
        total: 4,
        imported: 3,
        created: 3,
        review: 1,
        reviewReasons: [{ reason: "COVERAGE_UNSUPPORTED", count: 1 }],
      });
      const provider = new MockCoverageProvider();
      const outcomes = [];
      for (let i = 0; i < 3; i++) {
        outcomes.push(await processNextCoverage(worker, provider));
      }
      assert.deepEqual(outcomes.sort(), [
        "COMPLETED",
        "COMPLETED",
        "NEEDS_REVIEW",
      ]);
      assert.equal(await processNextCoverage(worker, provider), "IDLE");
      const records = await owner.query(
        "SELECT id FROM app.verifications WHERE organization_id=$1",
        [clinic.id],
      );
      assert.equal(records.rowCount, 3);
      const states = [];
      for (const row of records.rows) {
        const path =
          "/v1/organizations/" + clinic.id + "/verifications/" + row.id;
        const detail = await (await client.request(path)).json();
        states.push(detail.coverageState);
        if (detail.evidence) assert.equal(detail.evidence.provider, "MOCK");
        await outsider.request(path, { expected: 403 });
      }
      assert.deepEqual(states.sort(), ["ACTIVE", "INACTIVE", "UNKNOWN"]);

      // Only in this disposable database, advance the cooldown, not the
      // production or local operator's clock or clinical records.
      await owner.query(
        "UPDATE app.ehr_healthie_operations SET next_read_at=clock_timestamp() WHERE organization_id=$1",
        [clinic.id],
      );
      assert.deepEqual(await sync(), {
        kind: "COMPLETE",
        total: 4,
        imported: 3,
        created: 0,
        review: 1,
        reviewReasons: [{ reason: "COVERAGE_UNSUPPORTED", count: 1 }],
      });
      assert.equal(await processNextCoverage(worker, provider), "IDLE");
      const replay = await owner.query(
        "SELECT id FROM app.verifications WHERE organization_id=$1",
        [clinic.id],
      );
      assert.deepEqual(
        replay.rows.map((row) => row.id).sort(),
        records.rows.map((row) => row.id).sort(),
      );
    } finally {
      await Promise.all([
        api.onApplicationShutdown(),
        worker.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  });
});
