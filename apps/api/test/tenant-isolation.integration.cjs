const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Pool } = require("pg");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { establishTenant } = require("../dist/database/tenant-database");
const { assertRestrictedApiRole } = require("../dist/database/runtime-role");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("restricted runtime roles enforce tenant boundaries, composite foreign keys and pool isolation", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const db = new Database(url);
  const pool = new Pool({ connectionString: url, max: 1 });
  t.after(() => db.onApplicationShutdown());
  t.after(() => pool.end());
  const user = randomUUID();
  const other = randomUUID();
  const a = randomUUID();
  const b = randomUUID();
  const parent = randomUUID();
  await db.query(
    "INSERT INTO app.users (id,email,password_hash) VALUES ($1,$2,'synthetic'),($3,$4,'synthetic')",
    [user, user + "@example.invalid", other, other + "@example.invalid"],
  );
  await db.query(
    "INSERT INTO app.organizations (id,name,npi) VALUES ($1,'Tenant A','1234567893'),($2,'Tenant B','1234567893')",
    [a, b],
  );
  await db.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'owner'),($2,$3,'viewer'),($2,$4,'owner')",
    [a, b, user, other],
  );

  // This is a disposable clinical-table analogue, not production patient data.
  await db.query(`CREATE TABLE app.tenant_probe (
    organization_id uuid NOT NULL REFERENCES app.organizations(id),
    id uuid NOT NULL,
    PRIMARY KEY (organization_id, id)
  );
  CREATE TABLE app.tenant_probe_child (
    organization_id uuid NOT NULL,
    id uuid NOT NULL,
    parent_id uuid NOT NULL,
    PRIMARY KEY (organization_id, id),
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
  t.after(async () => {
    const cleanup = new Pool({ connectionString: url });
    try {
      await cleanup.query(
        "DROP TABLE IF EXISTS app.tenant_probe_child, app.tenant_probe",
      );
    } finally {
      await cleanup.end();
    }
  });

  const transaction = async (role, fn) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        role === "worker"
          ? "SET LOCAL ROLE clearcheck_worker"
          : "SET LOCAL ROLE clearcheck_api",
      );
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };
  await assert.rejects(
    assertRestrictedApiRole(db),
    /restricted database credentials/,
  );
  await transaction("api", async (c) => {
    await assertRestrictedApiRole({ query: (sql) => c.query(sql) });
    assert.equal((await c.query("SELECT * FROM app.tenant_probe")).rowCount, 0);
    await establishTenant(c, user, a, "clinic:write");
    await c.query("INSERT INTO app.tenant_probe VALUES ($1,$2)", [a, parent]);
    assert.equal((await c.query("SELECT * FROM app.tenant_probe")).rowCount, 1);
  });
  await transaction("api", async (c) => {
    assert.equal(
      (await c.query("SELECT app.current_organization_id() AS tenant")).rows[0]
        .tenant,
      null,
    );
    assert.equal((await c.query("SELECT * FROM app.tenant_probe")).rowCount, 0);
    await establishTenant(c, user, b, "clinic:read");
    assert.equal((await c.query("SELECT * FROM app.tenant_probe")).rowCount, 0);
  });
  await assert.rejects(
    transaction("api", async (c) => {
      await establishTenant(c, user, b, "clinic:write");
    }),
    { status: 403 },
  );
  await assert.rejects(
    transaction("api", async (c) => {
      await establishTenant(c, other, a, "clinic:read");
    }),
    { status: 403 },
  );
  await assert.rejects(
    transaction("api", async (c) => {
      await establishTenant(c, user, a, "clinic:write");
      await c.query("INSERT INTO app.tenant_probe VALUES ($1,$2)", [
        b,
        randomUUID(),
      ]);
    }),
    { code: "42501" },
  );
  await assert.rejects(
    transaction("api", async (c) => {
      await establishTenant(c, other, b, "clinic:write");
      await c.query("INSERT INTO app.tenant_probe_child VALUES ($1,$2,$3)", [
        b,
        randomUUID(),
        parent,
      ]);
    }),
    { code: "23503" },
  );
  await transaction("api", async (c) => {
    assert.equal(
      (await c.query("SELECT app.current_organization_id() AS tenant")).rows[0]
        .tenant,
      null,
    );
    assert.equal((await c.query("SELECT * FROM app.tenant_probe")).rowCount, 0);
  });
  await assert.rejects(
    transaction("worker", (c) => c.query("SELECT * FROM app.users")),
    { code: "42501" },
  );
});
