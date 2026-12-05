const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("verification metadata and immutable inputs enforce actual tenant and runtime boundaries", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "verify_api_" + randomUUID().replaceAll("-", "");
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
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Appointment A','1234567893',$3),($2,'Appointment B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'staff'),($2,$3,'staff')",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.clinic_locations (organization_id,id,name,is_default) VALUES ($1,$1,'Main location',true),($2,$2,'Main location',true)",
    [a, b],
  );
  const tenant = new TenantDatabase(db);
  const fixture = (org) =>
    tenant.run(actor, org, "clinic:write", async (c) => {
      const patient = await c.query(
        "INSERT INTO app.patients (organization_id,first_name,last_name,date_of_birth) VALUES ($1,'Synthetic','Patient','1990-01-01') RETURNING id",
        [org],
      );
      const patientId = patient.rows[0].id;
      const policy = await c.query(
        `INSERT INTO app.insurance_policies
         (organization_id,patient_id,payer_id,payer_name,member_id,relationship,priority)
         VALUES ($1,$2,'MOCK','Mock payer','TEST-1234','self',1) RETURNING id`,
        [org, patientId],
      );
      return { patientId, policyId: policy.rows[0].id };
    });
  const first = await fixture(a);
  const second = await fixture(a);
  const foreign = await fixture(b);
  const check = (c, org, patient, policy, id, parent = null) =>
    c.query(
      `INSERT INTO app.verifications
       (organization_id,id,patient_id,policy_id,parent_id,requested_by,
        kind,priority,patient_revision,service_date,service_type,location_id)
       VALUES ($1,$2,$3,$4,$5,$6,'BENEFITS','NORMAL',1,'2026-12-04','PT',$1)`,
      [org, id, patient, policy, parent, actor],
    );
  await tenant.run(actor, a, "clinic:read", async (c) => {
    assert.deepEqual(
      (await c.query("SELECT id FROM app.clinic_locations")).rows,
      [{ id: a }],
    );
  });
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      c.query(
        `INSERT INTO app.verifications
         (organization_id,id,patient_id,policy_id,requested_by,kind,priority,
          patient_revision,service_date,service_type,location_id)
         VALUES ($1,$2,$3,$4,$5,'BENEFITS','NORMAL',1,'2026-12-04','PT',$6)`,
        [a, randomUUID(), first.patientId, first.policyId, actor, b],
      ),
    ),
    { code: "23503" },
  );
  const id = randomUUID();
  await tenant.run(actor, a, "clinic:write", async (c) => {
    await check(c, a, first.patientId, first.policyId, id);
    await c.query(
      "INSERT INTO app.verification_inputs (organization_id,verification_id,schema_version,snapshot) VALUES ($1,$2,1,$3)",
      [a, id, { synthetic: true }],
    );
    const result = await c.query(
      "SELECT execution_state,coverage_state,finished_at FROM app.verifications WHERE id = $1",
      [id],
    );
    assert.deepEqual(result.rows, [
      {
        execution_state: "QUEUED",
        coverage_state: "UNKNOWN",
        finished_at: null,
      },
    ]);
  });
  await assert.rejects(
    tenant.run(actor, a, "eligibility:submit", (c) =>
      check(c, a, first.patientId, first.policyId, randomUUID()),
    ),
    { code: "23505" },
  );
  const foreignId = randomUUID();
  await tenant.run(actor, b, "clinic:write", (c) =>
    check(c, b, foreign.patientId, foreign.policyId, foreignId),
  );
  await tenant.run(actor, a, "clinic:read", async (c) => {
    assert.deepEqual((await c.query("SELECT id FROM app.verifications")).rows, [
      { id },
    ]);
  });
  assert.equal(
    (await db.query("SELECT id FROM app.verifications")).rowCount,
    0,
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      check(c, a, first.patientId, second.policyId, randomUUID()),
    ),
    { code: "23503" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      check(c, a, second.patientId, second.policyId, randomUUID(), id),
    ),
    { code: "23503" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      check(c, b, foreign.patientId, foreign.policyId, randomUUID()),
    ),
    { code: "42501" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      c.query(
        "INSERT INTO app.verification_inputs (organization_id,verification_id,schema_version,snapshot) VALUES ($1,$2,1,'{}')",
        [b, foreignId],
      ),
    ),
    { code: "42501" },
  );
  for (const sql of [
    "SELECT snapshot FROM app.verification_inputs",
    "UPDATE app.verification_inputs SET snapshot = '{}'",
    "DELETE FROM app.verification_inputs",
    "UPDATE app.verifications SET execution_state = 'COMPLETED'",
    "DELETE FROM app.verifications",
  ]) {
    await assert.rejects(db.query(sql), { code: "42501" });
  }
  await assert.rejects(
    admin.query(
      "UPDATE app.verifications SET execution_state = 'PROCESSING', coverage_state = 'ACTIVE' WHERE organization_id = $1 AND id = $2",
      [a, id],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    admin.query(
      "UPDATE app.verifications SET execution_state = 'COMPLETED' WHERE organization_id = $1 AND id = $2",
      [a, id],
    ),
    { code: "23514" },
  );
});
