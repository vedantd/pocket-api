const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { verifyPassword } = require("../dist/users/password");
const { EmailDelivery } = require("../dist/users/email-delivery");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("registration proves email possession, never overwrites passwords, and rejects replay", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const db = new Database(url);
  t.after(() => db.onApplicationShutdown());
  await db.query("DELETE FROM app.auth_rate_limits");
  const app = await createApplication(
    readEnvironment({
      DATABASE_URL: url,
      NODE_ENV: "test",
      SWAGGER_ENABLED: "false",
    }),
  );
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const endpoint =
    "http://127.0.0.1:" + app.getHttpServer().address().port + "/v1/auth/";
  const post = (path, body) =>
    fetch(endpoint + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify(body),
    });
  const email = randomUUID() + "@example.invalid";
  const password = "synthetic-test-password";
  const mailbox = app.get(EmailDelivery);
  const start = await post("register", { email: email.toUpperCase() });
  assert.equal(start.status, 202);
  assert.deepEqual(await start.json(), { accepted: true });
  assert.equal(
    (await db.query("SELECT id FROM app.users WHERE email = $1", [email]))
      .rowCount,
    0,
  );
  // Pin the window so the retry assertions cannot race an hourly rollover.
  await db.query(
    "UPDATE app.auth_rate_limits SET window_start = now() + interval '2 hours' WHERE scope = 'register_email' AND key_hash = $1",
    [createHash("sha256").update(email).digest()],
  );
  const token = mailbox.takeTestToken(email, "registration");
  const tokenHash = createHash("sha256").update(token).digest();
  assert.equal(
    (
      await db.query(
        "SELECT email FROM app.registration_challenges WHERE token_hash = $1",
        [tokenHash],
      )
    ).rows[0].email,
    email,
  );
  const results = await Promise.all([
    post("register/complete", { token, password }),
    post("register/complete", { token, password }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 400]);
  const second = await post("register", { email });
  assert.equal(second.status, 202);
  assert.deepEqual(await second.json(), { accepted: true });
  const secondToken = mailbox.takeTestToken(email, "registration");
  assert.equal(
    (
      await post("register/complete", {
        token: secondToken,
        password: "attacker-password-123",
      })
    ).status,
    204,
  );
  const stored = await db.query(
    "SELECT password_hash,email_verified_at FROM app.users WHERE email = $1",
    [email],
  );
  assert.equal(stored.rowCount, 1);
  assert.ok(stored.rows[0].email_verified_at);
  assert.ok(await verifyPassword(password, stored.rows[0].password_hash));
  assert.equal(
    await verifyPassword("attacker-password-123", stored.rows[0].password_hash),
    false,
  );
  assert.equal((await post("register", { email })).status, 202);
  const expired = mailbox.takeTestToken(email, "registration");
  await db.query(
    "UPDATE app.registration_challenges SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE token_hash = $1",
    [createHash("sha256").update(expired).digest()],
  );
  assert.equal(
    (await post("register/complete", { token: expired, password })).status,
    400,
  );
  assert.equal((await post("register", { email })).status, 202);
  assert.equal(mailbox.takeTestToken(email, "registration"), undefined);
  assert.equal((await post("register", { email, password })).status, 400);
  const other = randomUUID() + "@example.invalid";
  assert.equal((await post("register", { email: other })).status, 202);
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM app.registration_challenges WHERE token_hash = $1",
        [createHash("sha256").update(expired).digest()],
      )
    ).rowCount,
    0,
  );
});
