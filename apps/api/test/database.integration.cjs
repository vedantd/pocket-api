const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");

const url = process.env.TEST_DATABASE_URL;
if (!url)
  throw new Error(
    "TEST_DATABASE_URL is required; use an isolated synthetic test database",
  );

test("migrations are repeatable and failed transactions roll back", async (t) => {
  const directory = resolve(__dirname, "../migrations");
  await migrate(url, directory);
  await migrate(url, directory);
  const db = new Database(url);
  t.after(() => db.onApplicationShutdown());
  const applied = await db.query(
    "SELECT name FROM public.clearcheck_schema_migrations WHERE name = $1",
    ["0001_create_app_schema.sql"],
  );
  assert.equal(applied.rowCount, 1);
  const table = "app.test_" + randomUUID().replaceAll("-", "");
  // Identifier is generated locally from a UUID, never derived from request input.
  await assert.rejects(
    db.transaction(async (client) => {
      await client.query("CREATE TABLE " + table + " (id integer)");
      throw new Error("force rollback");
    }),
    /force rollback/,
  );
  const check = await db.query("SELECT to_regclass($1) AS relation", [table]);
  assert.equal(check.rows[0].relation, null);
  assert.equal((await db.query("SELECT 1 AS value")).rows[0].value, 1);
});
