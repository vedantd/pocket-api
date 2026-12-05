const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("EHR links are typed, immutable and isolated by tenant and connection", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "ehr_api_" + randomUUID().replaceAll("-", "");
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
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'staff'),($2,$3,'staff')",
    [a, b, actor],
  );
  const tenant = new TenantDatabase(db);
  const run = (org, fn) => tenant.run(actor, org, "clinic:write", fn);

  const seed = (org) =>
    run(org, async (c) => {
      const connection = await c.query(
        "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'synthetic') RETURNING id",
        [org],
      );
      const patient = await c.query(
        "INSERT INTO app.patients (organization_id,first_name,last_name,date_of_birth) VALUES ($1,'Synthetic','Patient','1990-01-01') RETURNING id",
        [org],
      );
      return { connection: connection.rows[0].id, patient: patient.rows[0].id };
    });
  const first = await seed(a);
  const second = await seed(b);
  const insert = (c, org, connection, patient, external = "same-id") =>
    c.query(
      `INSERT INTO app.ehr_resource_links
       (organization_id,connection_id,resource_type,external_id,patient_id)
       VALUES ($1,$2,'Patient',$3,$4)`,
      [org, connection, external, patient],
    );
  await run(a, (c) => insert(c, a, first.connection, first.patient));
  await run(b, (c) => insert(c, b, second.connection, second.patient));
  await run(a, async (c) => {
    const links = await c.query(
      "SELECT patient_id FROM app.ehr_resource_links",
    );
    assert.deepEqual(links.rows, [{ patient_id: first.patient }]);
    assert.equal(
      (await c.query("SELECT id FROM app.ehr_connections")).rowCount,
      1,
    );
  });
  assert.equal(
    (await db.query("SELECT * FROM app.ehr_resource_links")).rowCount,
    0,
  );
  for (const [connection, patient, external, code] of [
    [first.connection, first.patient, "same-id", "23505"],
    [first.connection, first.patient, "other-id", "23505"],
    [second.connection, first.patient, "wrong-connection", "23503"],
    [first.connection, second.patient, "wrong-patient", "23503"],
    [first.connection, first.patient, "../Patient/wrong", "23514"],
  ]) {
    await assert.rejects(
      run(a, (c) => insert(c, a, connection, patient, external)),
      { code },
    );
  }
  await assert.rejects(
    run(a, (c) =>
      c.query(
        `INSERT INTO app.ehr_resource_links
         (organization_id,connection_id,resource_type,external_id,patient_id)
         VALUES ($1,$2,'Coverage','wrong-type',$3)`,
        [a, first.connection, first.patient],
      ),
    ),
    { code: "23514" },
  );
  await assert.rejects(
    run(a, (c) => insert(c, b, second.connection, second.patient, "other-id")),
    { code: "42501" },
  );
  await assert.rejects(db.query("DELETE FROM app.ehr_resource_links"), {
    code: "42501",
  });
  await assert.rejects(
    db.query("UPDATE app.ehr_resource_links SET external_id = 'changed'"),
    { code: "42501" },
  );
});
