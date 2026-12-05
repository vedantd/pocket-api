const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("insurance policy storage enforces patient tenancy and subscriber invariants", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "policy_api_" + randomUUID().replaceAll("-", "");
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
  const patientA = randomUUID();
  const patientB = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [actor, actor + "@example.invalid"],
  );
  await admin.query(
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Policy A','1234567893',$3),($2,'Policy B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'staff'),($2,$3,'staff')",
    [a, b, actor],
  );
  await admin.query(
    `INSERT INTO app.patients (organization_id,id,first_name,last_name,date_of_birth)
     VALUES ($1,$3,'Synthetic','A',DATE '1990-01-01'),
            ($2,$4,'Synthetic','B',DATE '1990-01-01')`,
    [a, b, patientA, patientB],
  );
  const tenant = new TenantDatabase(db);
  const insert = (c, org, patient, priority = 1, relation = "self") =>
    c.query(
      `INSERT INTO app.insurance_policies
       (organization_id,patient_id,payer_id,payer_name,member_id,relationship,priority)
       VALUES ($1,$2,'SYNTHETIC','Mock payer','MOCK-1234',$3,$4) RETURNING id`,
      [org, patient, relation, priority],
    );
  const policy = await tenant.run(actor, a, "clinic:write", (c) =>
    insert(c, a, patientA),
  );
  await tenant.run(actor, b, "clinic:write", (c) => insert(c, b, patientB));
  await tenant.run(actor, a, "clinic:read", async (c) => {
    assert.deepEqual(
      (await c.query("SELECT id FROM app.insurance_policies")).rows,
      policy.rows,
    );
  });
  assert.equal(
    (await db.query("SELECT id FROM app.insurance_policies")).rowCount,
    0,
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) => insert(c, a, patientB)),
    { code: "23503" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) => insert(c, b, patientB)),
    { code: "42501" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) => insert(c, a, patientA)),
    { code: "23505" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      insert(c, a, patientA, 2, "child"),
    ),
    { code: "23514" },
  );
  await tenant.run(actor, a, "clinic:write", (c) =>
    c.query(
      `INSERT INTO app.insurance_policies
       (organization_id,patient_id,payer_id,payer_name,member_id,relationship,priority,
        subscriber_first_name,subscriber_last_name,subscriber_date_of_birth)
       VALUES ($1,$2,'SYNTHETIC','Mock payer','MOCK-5678','child',2,
        'Synthetic','Subscriber',DATE '1965-01-01')`,
      [a, patientA],
    ),
  );
  await assert.rejects(db.query("DELETE FROM app.insurance_policies"), {
    code: "42501",
  });
});
