const { test } = require("node:test");
const { registerAccount } = require("./helpers/register.cjs");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { hashPassword } = require("../dist/users/password");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("opaque sessions expire, revoke and reject cross-origin mutations; login is throttled", async (t) => {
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
  const email = randomUUID() + "@example.invalid";
  const password = "synthetic-test-password";
  const post = (path, body, cookie, origin = "http://localhost:3000") =>
    fetch(endpoint + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
  await registerAccount(app, post, { email, password });
  assert.equal(
    (await post("login", { email, password: "wrong-password" })).status,
    401,
  );
  const login = await post("login", { email, password });
  assert.equal(login.status, 200);
  const header = login.headers.get("set-cookie");
  assert.match(header, /HttpOnly/i);
  assert.match(header, /SameSite=Strict/i);
  const cookie = header.split(";")[0];
  const token = cookie.split("=")[1];
  const hash = createHash("sha256").update(token).digest();
  assert.equal(
    (
      await db.query("SELECT id FROM app.sessions WHERE token_hash = $1", [
        hash,
      ])
    ).rowCount,
    1,
  );
  const me = () => fetch(endpoint + "me", { headers: { cookie } });
  assert.equal((await me()).status, 200);
  assert.equal(
    (await post("logout", {}, cookie, "https://evil.example.invalid")).status,
    403,
  );
  assert.equal((await me()).status, 200);
  assert.equal((await post("logout", {}, cookie)).status, 204);
  assert.equal((await me()).status, 401);
  const second = (await post("login", { email, password })).headers
    .get("set-cookie")
    .split(";")[0];
  const secondHash = createHash("sha256").update(second.split("=")[1]).digest();
  await db.query(
    "UPDATE app.sessions SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE token_hash = $1",
    [secondHash],
  );
  assert.equal(
    (await fetch(endpoint + "me", { headers: { cookie: second } })).status,
    401,
  );
  // An existing unverified account must not login or authenticate an old session.
  const unverified = randomUUID() + "@example.invalid";
  const user = await db.query(
    "INSERT INTO app.users (email,password_hash) VALUES ($1,$2) RETURNING id",
    [unverified, await hashPassword(password)],
  );
  assert.equal(
    (await post("login", { email: unverified, password })).status,
    401,
  );
  const oldToken = "b".repeat(43);
  await db.query(
    "INSERT INTO app.sessions (user_id,token_hash,expires_at) VALUES ($1,$2,now() + interval '1 hour')",
    [user.rows[0].id, createHash("sha256").update(oldToken).digest()],
  );
  assert.equal(
    (
      await fetch(endpoint + "me", {
        headers: { cookie: "clearcheck_session=" + oldToken },
      })
    ).status,
    401,
  );
  await db.query(
    "UPDATE app.auth_rate_limits SET attempts = 10, window_start = now() + interval '2 minutes' WHERE scope = 'login_email' AND key_hash = $1",
    [createHash("sha256").update(email).digest()],
  );
  assert.equal((await post("login", { email, password })).status, 429);
  // Pin the counter window ahead of the test clock to exercise the
  // concurrency boundary without a real-time minute rollover.
  await db.query(
    "UPDATE app.auth_rate_limits SET attempts = 19, window_start = now() + interval '2 minutes' WHERE scope = $1",
    ["login_ip"],
  );
  const attempts = await Promise.all([
    post("login", { email, password: "short" }),
    post("login", { email, password: "short" }),
  ]);
  assert.deepEqual(
    attempts.map((response) => response.status).sort(),
    [400, 429],
  );
});
