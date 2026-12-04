const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Database } = require("../dist/database/database");
const { ReadinessProbe } = require("../dist/database/readiness-probe");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("real PostgreSQL pool commits, rolls back and reports readiness", async (t) => {
  const db = new Database(url);
  const probe = new ReadinessProbe(url);
  t.after(() => db.onApplicationShutdown());
  t.after(() => probe.onApplicationShutdown());
  assert.equal(await probe.ready(), true);
  const table = "public.test_" + randomUUID().replaceAll("-", "");
  await assert.rejects(
    db.transaction(async (client) => {
      await client.query("CREATE TABLE " + table + " (id integer)");
      throw new Error("force rollback");
    }),
    /force rollback/,
  );
  assert.equal(
    (await db.query("SELECT to_regclass($1) AS relation", [table])).rows[0]
      .relation,
    null,
  );
  await db.transaction(async (client) => {
    await client.query("CREATE TABLE " + table + " (id integer)");
    await client.query("INSERT INTO " + table + " VALUES ($1)", [42]);
  });
  try {
    assert.equal((await db.query("SELECT id FROM " + table)).rows[0].id, 42);
  } finally {
    await db.query("DROP TABLE " + table);
  }
});
