const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Pool } = require("pg");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const {
  establishTenant,
  TenantDatabase,
} = require("../dist/database/tenant-database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("tenant authorization locks membership until commit and rejects a subsequent downgrade", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const db = new Database(url);
  const pool = new Pool({ connectionString: url, max: 2 });
  t.after(() => db.onApplicationShutdown());
  t.after(() => pool.end());
  const user = randomUUID();
  const org = randomUUID();
  await db.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [user, user + "@example.invalid"],
  );
  await db.query(
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Lock probe','1234567893',$2)",
    [org, user],
  );
  await db.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,'staff')",
    [org, user],
  );
  const active = await pool.connect();
  const downgrade = await pool.connect();
  try {
    await active.query("BEGIN");
    await establishTenant(active, user, org, "clinic:write");
    await downgrade.query("BEGIN");
    // NOWAIT demonstrates conflicting locks without sleeps or timing guesses.
    await assert.rejects(
      downgrade.query(
        "SELECT role FROM app.organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE NOWAIT",
        [org, user],
      ),
      { code: "55P03" },
    );
    await downgrade.query("ROLLBACK");
    await active.query("COMMIT");
    await downgrade.query(
      "UPDATE app.organization_memberships SET role = 'viewer' WHERE organization_id = $1 AND user_id = $2",
      [org, user],
    );
    const tenant = new TenantDatabase(db);
    await assert.rejects(
      tenant.run(user, org, "clinic:write", async () => {
        assert.fail("downgraded actor reached operation");
      }),
      { status: 403 },
    );
    assert.equal(
      await tenant.run(user, org, "clinic:read", async () => true),
      true,
    );
  } finally {
    // Also release locks if an assertion fails before commit.
    try {
      await active.query("ROLLBACK");
      await downgrade.query("ROLLBACK");
    } finally {
      active.release();
      downgrade.release();
    }
  }
});
