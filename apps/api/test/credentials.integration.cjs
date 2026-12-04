const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { hashPassword, verifyPassword } = require("../dist/users/password");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("credential storage enforces normalized unique emails without exposing an enrollment route", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const db = new Database(url);
  t.after(() => db.onApplicationShutdown());
  const email = randomUUID() + "@example.invalid";
  const password = "synthetic-test-password";
  const hash = await hashPassword(password);
  const insert = (address) =>
    db.query(
      "INSERT INTO app.users (email,password_hash) VALUES ($1,$2) RETURNING email_verified_at",
      [address, hash],
    );
  try {
    assert.equal((await insert(email)).rows[0].email_verified_at, null);
    await assert.rejects(insert(email), { code: "23505" });
    await assert.rejects(insert(email.toUpperCase()), { code: "23514" });
    const stored = await db.query(
      "SELECT password_hash FROM app.users WHERE email = $1",
      [email],
    );
    assert.ok(await verifyPassword(password, stored.rows[0].password_hash));
  } finally {
    await db.query("DELETE FROM app.users WHERE email = $1", [email]);
  }
});
