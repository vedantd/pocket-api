const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validateDatabaseUrl } = require("../dist/config/database-url");
const {
  safeMigrationFailure,
  MigrationFailure,
} = require("../dist/database/migrate");
const base = "postgresql://localhost:5432/test";

test("production database requires certificate and hostname verification", () => {
  assert.doesNotThrow(() => validateDatabaseUrl(base, false));
  assert.doesNotThrow(() =>
    validateDatabaseUrl(base + "?sslmode=verify-full", true),
  );
  for (const query of [
    "",
    "?sslmode=require",
    "?sslmode=disable",
    "?sslmode=verify-full&sslmode=disable",
    "?sslmode=verify-full&ssl=no-verify",
  ]) {
    assert.throws(() => validateDatabaseUrl(base + query, true), /verify-full/);
  }
});

test("migration diagnostics expose only approved categories and filenames", () => {
  assert.equal(
    safeMigrationFailure(
      new MigrationFailure("CHECKSUM_CHANGED", "0001_initial.sql"),
    ),
    "Migration failed: CHECKSUM_CHANGED (0001_initial.sql)",
  );
  assert.equal(
    safeMigrationFailure(new Error("secret-password")),
    "Migration failed: DATABASE_OR_FILESYSTEM_ERROR",
  );
});

test("rollback failure discards the checked-out connection", async (t) => {
  const { Pool } = require("pg");
  const { Database } = require("../dist/database/database");
  const db = new Database(base);
  t.after(() => db.onApplicationShutdown());
  const original = new Error("operation failed");
  const commands = [];
  let discarded;
  t.mock.method(Pool.prototype, "connect", async () => ({
    query: async (sql) => {
      commands.push(sql);
      if (sql === "ROLLBACK") throw new Error("connection lost");
    },
    release: (destroy) => {
      discarded = destroy;
    },
  }));
  await assert.rejects(
    db.transaction(async () => {
      throw original;
    }),
    (error) => error === original,
  );
  assert.deepEqual(commands, ["BEGIN", "ROLLBACK"]);
  assert.equal(discarded, true);
});
