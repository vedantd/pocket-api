const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const {
  migrate,
  MigrationFailure,
  safeMigrationFailure,
} = require("../dist/database/migrate");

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

test("migration runner bounds queries and destroys a failed advisory-lock connection", async (t) => {
  let discarded = false;
  t.mock.method(Pool.prototype, "connect", async function () {
    assert.equal(this.options.query_timeout, 65000);
    assert.equal(this.options.statement_timeout, 60000);
    assert.equal(this.options.lock_timeout, 5000);
    return {
      query: async () => {
        throw new Error("network read timeout");
      },
      release: (destroy) => {
        discarded = destroy;
      },
    };
  });
  await assert.rejects(
    migrate("postgresql://127.0.0.1:1/test", "unused"),
    /network read timeout/,
  );
  assert.equal(discarded, true);
});
