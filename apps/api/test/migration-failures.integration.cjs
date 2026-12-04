const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, cp, rm, appendFile, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { resolve, join } = require("node:path");
const { Pool } = require("pg");
const { migrate } = require("../dist/database/migrate");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("migration runner rejects changed, missing, out-of-order and failed files and competing runners", async (t) => {
  const directory = resolve(__dirname, "../migrations");
  await migrate(url, directory);
  const fixture = await mkdtemp(join(tmpdir(), "clearcheck-migrations-"));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  await cp(directory, fixture, { recursive: true });
  const initial = join(fixture, "0001_create_app_schema.sql");
  await appendFile(initial, "\n-- changed\n");
  await assert.rejects(migrate(url, fixture), { message: "CHECKSUM_CHANGED" });
  await rm(initial);
  const future = join(fixture, "9999_test_failure.sql");
  await writeFile(future, "SELECT 1;");
  await assert.rejects(migrate(url, fixture), {
    message: "MISSING_APPLIED_FILE",
  });
  await cp(join(directory, "0001_create_app_schema.sql"), initial);
  const earlier = join(fixture, "0000_out_of_order.sql");
  await writeFile(earlier, "SELECT 1;");
  await assert.rejects(migrate(url, fixture), { message: "OUT_OF_ORDER" });
  await rm(earlier);
  await writeFile(
    future,
    "CREATE TABLE app.migration_rollback_probe (id integer); SELECT 1 / 0;",
  );
  await assert.rejects(migrate(url, fixture), { message: "SQL_FAILED" });
  const pool = new Pool({ connectionString: url });
  t.after(() => pool.end());
  const client = await pool.connect();
  try {
    const result = await client.query(
      "SELECT to_regclass('app.migration_rollback_probe') AS relation",
    );
    assert.equal(result.rows[0].relation, null);
    assert.equal(
      (
        await client.query(
          "SELECT name FROM public.clearcheck_schema_migrations WHERE name = $1",
          ["9999_test_failure.sql"],
        )
      ).rowCount,
      0,
    );
    await client.query("SELECT pg_advisory_lock($1::bigint)", [1484053947]);
    await assert.rejects(migrate(url, directory), { message: "LOCK_BUSY" });
  } finally {
    await client.query("SELECT pg_advisory_unlock($1::bigint)", [1484053947]);
    client.release();
  }
  await migrate(url, directory);
});
