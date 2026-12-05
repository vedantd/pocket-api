const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Pool } = require("pg");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const {
  lockOrganization,
} = require("../dist/organizations/organization-lock");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("organization lock serializes team changes without blocking foreign key checks", async (t) => {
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
  const team = await pool.connect();
  const clinical = await pool.connect();
  try {
    await team.query("BEGIN");
    await lockOrganization(team, org);
    await clinical.query("BEGIN");
    // PostgreSQL foreign-key checks acquire KEY SHARE on the parent.
    assert.equal(
      (
        await clinical.query(
          "SELECT id FROM app.organizations WHERE id = $1 FOR KEY SHARE NOWAIT",
          [org],
        )
      ).rowCount,
      1,
    );
    // A competing team mutation must still conflict.
    await assert.rejects(
      clinical.query(
        "SELECT id FROM app.organizations WHERE id = $1 FOR NO KEY UPDATE NOWAIT",
        [org],
      ),
      { code: "55P03" },
    );
  } finally {
    try {
      await clinical.query("ROLLBACK");
      await team.query("ROLLBACK");
    } finally {
      clinical.release();
      team.release();
    }
  }
});
