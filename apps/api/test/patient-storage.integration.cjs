const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("patient table enforces real tenant policies and demographic constraints", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "patient_api_" + randomUUID().replaceAll("-", "");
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
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Patient A','1234567893',$3),($2,'Patient B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'staff'),($2,$3,'staff')",
    [a, b, actor],
  );
  const tenant = new TenantDatabase(db);
  const insert = (client, org, first = "Synthetic", dob = "1990-02-28") =>
    client.query(
      "INSERT INTO app.patients (organization_id,first_name,last_name,date_of_birth) VALUES ($1,$2,'Patient',$3) RETURNING id",
      [org, first, dob],
    );
  const first = await tenant.run(actor, a, "clinic:write", (c) => insert(c, a));
  await tenant.run(actor, b, "clinic:write", (c) => insert(c, b));
  assert.equal((await db.query("SELECT id FROM app.patients")).rowCount, 0);
  await tenant.run(actor, a, "clinic:read", async (c) => {
    const rows = await c.query("SELECT id FROM app.patients");
    assert.deepEqual(rows.rows, first.rows);
  });
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) => insert(c, b)),
    { code: "42501" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) => insert(c, a, " ")),
    { code: "23514" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      insert(c, a, "Synthetic", "2999-01-01"),
    ),
    { code: "23514" },
  );
  await assert.rejects(
    tenant.run(actor, a, "clinic:write", (c) =>
      insert(c, a, "Synthetic", "2026-02-30"),
    ),
    { code: "22008" },
  );
  await assert.rejects(db.query("DELETE FROM app.patients"), {
    code: "42501",
  });
  await assert.rejects(
    db.query("UPDATE app.patients SET organization_id = organization_id"),
    {
      code: "42501",
    },
  );
  await assert.rejects(
    admin.transaction(async (c) => {
      await c.query("SET LOCAL ROLE clearcheck_worker");
      await c.query("SELECT id FROM app.patients");
    }),
    { code: "42501" },
  );
});
