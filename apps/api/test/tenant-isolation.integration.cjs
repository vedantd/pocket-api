const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Pool } = require("pg");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const {
  TenantDatabase,
  establishTenant,
} = require("../dist/database/tenant-database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("real API login cannot read, update or move another clinic's records", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "rls_api_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  const db = new Database(runtime.toString());
  const pool = new Pool({ connectionString: runtime.toString(), max: 1 });
  t.after(async () => {
    try {
      await pool.end();
      await db.onApplicationShutdown();
      await admin.query(
        "DROP TABLE IF EXISTS app.tenant_probe_child, app.tenant_probe",
      );
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });

  const user = randomUUID();
  const other = randomUUID();
  const a = randomUUID();
  const b = randomUUID();
  const rowA = randomUUID();
  const rowB = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now()),($3,$4,'synthetic',now())",
    [user, user + "@example.invalid", other, other + "@example.invalid"],
  );
  await admin.query(
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Tenant A','1234567893',$3),($2,'Tenant B','1234567893',$4)",
    [a, b, user, other],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'owner'),($2,$3,'viewer'),($2,$4,'owner')",
    [a, b, user, other],
  );
  // Disposable analogues: actual patient tables follow in clinical-data work.
  await admin.query(`CREATE TABLE app.tenant_probe (
    organization_id uuid NOT NULL REFERENCES app.organizations(id),
    id uuid NOT NULL,
    PRIMARY KEY (organization_id,id)
  );
  CREATE TABLE app.tenant_probe_child (
    organization_id uuid NOT NULL,
    id uuid NOT NULL,
    parent_id uuid NOT NULL,
    PRIMARY KEY (organization_id,id),
    FOREIGN KEY (organization_id,parent_id) REFERENCES app.tenant_probe(organization_id,id)
  );
  ALTER TABLE app.tenant_probe ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.tenant_probe FORCE ROW LEVEL SECURITY;
  ALTER TABLE app.tenant_probe_child ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.tenant_probe_child FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_boundary ON app.tenant_probe TO clearcheck_api
    USING (organization_id = app.current_organization_id())
    WITH CHECK (organization_id = app.current_organization_id());
  CREATE POLICY tenant_boundary ON app.tenant_probe_child TO clearcheck_api
    USING (organization_id = app.current_organization_id())
    WITH CHECK (organization_id = app.current_organization_id());
  GRANT SELECT, INSERT, UPDATE, DELETE ON app.tenant_probe, app.tenant_probe_child TO clearcheck_api;`);
  const tenant = new TenantDatabase(db);
  const insert = (client, org, id) =>
    client.query("INSERT INTO app.tenant_probe VALUES ($1,$2)", [org, id]);
  await tenant.run(user, a, "clinic:write", (c) => insert(c, a, rowA));
  await tenant.run(other, b, "clinic:write", (c) => insert(c, b, rowB));
  assert.equal((await db.query("SELECT * FROM app.tenant_probe")).rowCount, 0);
  await tenant.run(user, a, "clinic:write", async (c) => {
    assert.deepEqual((await c.query("SELECT id FROM app.tenant_probe")).rows, [
      { id: rowA },
    ]);
    assert.equal(
      (
        await c.query("UPDATE app.tenant_probe SET id = $1 WHERE id = $2", [
          randomUUID(),
          rowB,
        ])
      ).rowCount,
      0,
    );
    assert.equal(
      (await c.query("DELETE FROM app.tenant_probe WHERE id = $1", [rowB]))
        .rowCount,
      0,
    );
  });
  await assert.rejects(
    tenant.run(user, a, "clinic:write", (c) =>
      c.query(
        "UPDATE app.tenant_probe SET organization_id = $1 WHERE id = $2",
        [b, rowA],
      ),
    ),
    { code: "42501" },
  );
  await assert.rejects(
    tenant.run(user, a, "clinic:write", (c) => insert(c, b, randomUUID())),
    { code: "42501" },
  );
  await assert.rejects(
    tenant.run(other, b, "clinic:write", (c) =>
      c.query("INSERT INTO app.tenant_probe_child VALUES ($1,$2,$3)", [
        b,
        randomUUID(),
        rowA,
      ]),
    ),
    { code: "23503" },
  );
  await assert.rejects(
    tenant.run(user, b, "clinic:write", async () => {}),
    {
      status: 403,
    },
  );
  await assert.rejects(
    tenant.run(other, a, "clinic:read", async () => {}),
    {
      status: 403,
    },
  );
  // Explicitly reuse one connection through both success and rollback paths.
  const c = await pool.connect();
  try {
    for (const end of ["COMMIT", "ROLLBACK"]) {
      await c.query("BEGIN");
      await establishTenant(c, user, a, "clinic:read");
      assert.equal(
        (await c.query("SELECT * FROM app.tenant_probe")).rowCount,
        1,
      );
      await c.query(end);
      assert.equal(
        (await c.query("SELECT app.current_organization_id() AS tenant"))
          .rows[0].tenant,
        null,
      );
      assert.equal(
        (await c.query("SELECT * FROM app.tenant_probe")).rowCount,
        0,
      );
    }
  } finally {
    c.release();
  }
  assert.equal(
    (await admin.query("SELECT * FROM app.tenant_probe")).rowCount,
    2,
  );
});
