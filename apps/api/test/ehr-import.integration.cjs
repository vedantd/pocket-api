const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");
const { importR4Visit } = require("../dist/ehr/import-r4-visit");
const {
  importNormalizedVisit,
} = require("../dist/ehr/import-normalized-visit");
const { normalizeR4Visit } = require("../dist/ehr/r4-visit");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

const mapping = {
  payerReference: "Organization/synthetic-payer",
  payerId: "MOCK",
  payerName: "Synthetic mock payer",
  serviceSystem: "https://example.invalid/rehab-service",
  serviceCode: "physical-therapy",
  serviceType: "PT",
  timeZone: "America/New_York",
};

function visit() {
  return {
    patient: {
      resourceType: "Patient",
      id: "synthetic-patient",
      active: true,
      name: [{ use: "official", given: ["Synthetic"], family: "Patient" }],
      birthDate: "1990-02-28",
    },
    coverage: {
      resourceType: "Coverage",
      id: "synthetic-policy",
      status: "active",
      beneficiary: { reference: "Patient/synthetic-patient" },
      subscriber: { reference: "Patient/synthetic-patient" },
      subscriberId: "TEST-ACTIVE",
      relationship: {
        coding: [
          {
            system:
              "http://terminology.hl7.org/CodeSystem/subscriber-relationship",
            code: "self",
          },
        ],
      },
      payor: [{ reference: "Organization/synthetic-payer" }],
      order: 1,
    },
    appointment: {
      resourceType: "Appointment",
      id: "synthetic-visit",
      status: "booked",
      start: "2026-12-08T09:30:00-05:00",
      end: "2026-12-08T10:00:00-05:00",
      serviceType: [
        {
          coding: [
            {
              system: mapping.serviceSystem,
              code: mapping.serviceCode,
            },
          ],
        },
      ],
      participant: [
        {
          actor: { reference: "Patient/synthetic-patient" },
          status: "accepted",
        },
      ],
    },
  };
}

test("EHR import is atomic, replayable and tenant scoped", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "ehr_import_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  const db = new Database(runtime.toString());
  t.after(async () => {
    try {
      await db.onApplicationShutdown();
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  const actor = randomUUID();
  const a = randomUUID();
  const b = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [actor, actor + "@example.invalid"],
  );
  await admin.query(
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'EHR A','1234567893',$3),($2,'EHR B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'staff'),($2,$3,'viewer')",
    [a, b, actor],
  );
  const tenant = new TenantDatabase(db);
  const connection = await tenant.run(actor, a, "clinic:write", async (c) => {
    const result = await c.query(
      "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'synthetic') RETURNING id",
      [a],
    );
    return result.rows[0].id;
  });
  const run = (input) =>
    importR4Visit(tenant, actor, a, connection, input, mapping);
  const outcomes = await Promise.all([run(visit()), run(visit())]);
  assert.equal(outcomes[0].kind, "IMPORTED");
  assert.equal(outcomes[1].kind, "IMPORTED");
  assert.equal(outcomes[0].appointmentId, outcomes[1].appointmentId);
  assert.equal(outcomes[0].patientId, outcomes[1].patientId);
  assert.equal(outcomes[0].policyId, outcomes[1].policyId);
  assert.equal(outcomes.filter((item) => item.createdAppointment).length, 1);

  const first = outcomes[0];
  // A different adapter can pass the same canonical contract without FHIR
  // knowledge in the persistence service. Replay must remain identical.
  const normalized = normalizeR4Visit(visit(), mapping);
  const canonicalReplay = await importNormalizedVisit(
    tenant,
    actor,
    a,
    connection,
    () => normalized,
  );
  assert.equal(canonicalReplay.kind, "IMPORTED");
  assert.equal(canonicalReplay.appointmentId, first.appointmentId);
  assert.equal(canonicalReplay.createdAppointment, false);
  const next = visit();
  next.appointment.id = "synthetic-second-visit";
  const second = await run(next);
  assert.equal(second.kind, "IMPORTED");
  assert.equal(second.patientId, first.patientId);
  assert.equal(second.policyId, first.policyId);
  assert.notEqual(second.appointmentId, first.appointmentId);

  const changed = visit();
  changed.appointment.start = "2026-12-08T09:45:00-05:00";
  await assert.rejects(run(changed), { status: 409 });
  const conflict = visit();
  conflict.coverage.id = "synthetic-conflicting-policy";
  conflict.appointment.id = "synthetic-conflicting-visit";
  await assert.rejects(run(conflict), { status: 409 });
  await assert.rejects(
    importR4Visit(tenant, actor, b, connection, visit(), mapping),
    { status: 403 },
  );
  await assert.rejects(
    importR4Visit(tenant, actor, a, randomUUID(), visit(), mapping),
    { status: 404 },
  );
  const rejected = visit();
  rejected.coverage.status = "cancelled";
  assert.deepEqual(await run(rejected), {
    kind: "REVIEW",
    reason: "COVERAGE_UNSUPPORTED",
  });

  await tenant.run(actor, a, "clinic:read", async (c) => {
    assert.equal((await c.query("SELECT id FROM app.patients")).rowCount, 1);
    assert.equal(
      (await c.query("SELECT id FROM app.insurance_policies")).rowCount,
      1,
    );
    assert.equal(
      (await c.query("SELECT id FROM app.appointments")).rowCount,
      2,
    );
    assert.equal(
      (await c.query("SELECT external_id FROM app.ehr_resource_links"))
        .rowCount,
      4,
    );
    const events = await c.query(
      "SELECT action FROM app.read_audit_history(NULL) ORDER BY action",
    );
    assert.deepEqual(
      events.rows.map((row) => row.action),
      [
        "APPOINTMENT_CREATED",
        "APPOINTMENT_CREATED",
        "INSURANCE_POLICY_CREATED",
        "PATIENT_CREATED",
      ],
    );
  });
  await tenant.run(actor, a, "clinic:write", (c) =>
    c.query("UPDATE app.appointments SET status = 'cancelled' WHERE id = $1", [
      first.appointmentId,
    ]),
  );
  await assert.rejects(run(visit()), { status: 409 });
});
