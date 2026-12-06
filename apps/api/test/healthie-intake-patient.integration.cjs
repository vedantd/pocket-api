const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");
const {
  HealthieIntakePatientStore,
} = require("../dist/ehr/providers/healthie/healthie-intake-patient-store");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("patient write is reserved once and reconciled across restarts", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "intake_" + randomUUID().replaceAll("-", "");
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
  const outsider = randomUUID();
  const org = randomUUID();
  const other = randomUUID();
  const scope = {
    connectionId: randomUUID(),
    externalOrganizationId: randomUUID(),
    credentialReference: randomUUID(),
  };
  await admin.query(
    `INSERT INTO app.users (id,email,password_hash,email_verified_at)
     VALUES ($1,$2,'synthetic',now()),($3,$4,'synthetic',now())`,
    [
      actor,
      actor + "@example.invalid",
      outsider,
      outsider + "@example.invalid",
    ],
  );
  await admin.query(
    `INSERT INTO app.organizations (id,name,npi,created_by)
     VALUES ($1,'Intake A','1234567893',$3),($2,'Intake B','1234567893',$4)`,
    [org, other, actor, outsider],
  );
  await admin.query(
    `INSERT INTO app.organization_memberships (organization_id,user_id,role)
     VALUES ($1,$3,'owner'),($2,$4,'owner')`,
    [org, other, actor, outsider],
  );
  await admin.query(
    `INSERT INTO app.ehr_connections (organization_id,id,source_key)
     VALUES ($1,$2,'healthie')`,
    [org, scope.connectionId],
  );
  await admin.query(
    `INSERT INTO app.ehr_connection_configurations
     (organization_id,connection_id,provider,environment,
      external_organization_id,credential_reference)
     VALUES ($1,$2,'healthie','sandbox',$3,$4)`,
    [
      org,
      scope.connectionId,
      scope.externalOrganizationId,
      scope.credentialReference,
    ],
  );

  const tenant = new TenantDatabase(db);
  const store = new HealthieIntakePatientStore(tenant);
  const patient = async () => {
    const id = randomUUID();
    await admin.query(
      `INSERT INTO app.patients
       (organization_id,id,first_name,last_name,date_of_birth)
       VALUES ($1,$2,'Avery','Demo','1990-01-01')`,
      [org, id],
    );
    return id;
  };

  const patientId = await patient();
  const reserve = () => store.reserve(actor, org, scope, patientId);
  const results = await Promise.all([reserve(), reserve()]);
  const dispatch = results.find((r) => r.kind === "DISPATCH");
  const replay = results.find((r) => r.kind === "RECONCILE");
  assert.ok(dispatch);
  assert.ok(replay);
  assert.deepEqual(replay.input, dispatch.input);
  assert.equal(dispatch.input.firstName, "Avery");

  const operationId = dispatch.input.operationId;
  // A new store has no in-memory knowledge of the initial reservation.
  const restarted = new HealthieIntakePatientStore(new TenantDatabase(db));
  await restarted.markReview(actor, org, scope, operationId);
  assert.deepEqual(
    await restarted.reserve(actor, org, scope, patientId),
    replay,
  );
  assert.equal(
    await restarted.confirm(actor, org, scope, operationId, "patient-1"),
    true,
  );
  assert.equal(
    await restarted.confirm(actor, org, scope, operationId, "patient-2"),
    false,
  );
  await restarted.markReview(actor, org, scope, operationId);
  assert.deepEqual(await reserve(), {
    kind: "LINKED",
    externalPatientId: "patient-1",
  });

  await assert.rejects(
    store.reserve(outsider, org, scope, patientId),
    (error) => error.getStatus() === 403,
  );
  await assert.rejects(
    store.reserve(outsider, other, scope, patientId),
    (error) => error.getStatus() === 404,
  );
  assert.equal(
    (
      await db.query(
        "SELECT operation_id FROM app.ehr_intake_patient_dispatches",
      )
    ).rowCount,
    0,
  );

  const changed = await patient();
  const pending = await store.reserve(actor, org, scope, changed);
  assert.equal(pending.kind, "DISPATCH");
  await admin.query(
    "UPDATE app.patients SET revision = revision + 1 WHERE organization_id = $1 AND id = $2",
    [org, changed],
  );
  assert.equal(
    await store.confirm(
      actor,
      org,
      scope,
      pending.input.operationId,
      "patient-3",
    ),
    false,
  );
  assert.equal(
    (await store.reserve(actor, org, scope, changed)).kind,
    "RECONCILE",
  );

  const competing = await patient();
  const competingDispatch = await store.reserve(actor, org, scope, competing);
  assert.equal(competingDispatch.kind, "DISPATCH");
  assert.equal(
    await store.confirm(
      actor,
      org,
      scope,
      competingDispatch.input.operationId,
      "patient-1",
    ),
    false,
  );
  assert.equal(
    (await store.reserve(actor, org, scope, competing)).kind,
    "RECONCILE",
  );
});
