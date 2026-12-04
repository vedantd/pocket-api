const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { verifyPassword } = require("../dist/users/password");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("concurrent normalized registrations create exactly one user", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const db = new Database(url);
  t.after(() => db.onApplicationShutdown());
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
    "http://127.0.0.1:" +
    app.getHttpServer().address().port +
    "/v1/auth/register";
  const email = randomUUID() + "@example.invalid";
  const password = "synthetic-test-password";
  const register = (body) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify(body),
    });
  const responses = await Promise.all([
    register({ email: email.toUpperCase(), password }),
    register({ email: " " + email + " ", password }),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [201, 409],
  );
  const created = await responses
    .find((response) => response.status === 201)
    .json();
  assert.equal(created.email, email);
  assert.equal(Object.hasOwn(created, "password_hash"), false);
  assert.equal(Object.hasOwn(created, "password"), false);
  const result = await db.query(
    "SELECT password_hash FROM app.users WHERE email = $1",
    [email],
  );
  assert.equal(result.rowCount, 1);
  assert.ok(await verifyPassword(password, result.rows[0].password_hash));
  assert.equal((await register({ email, password: "short" })).status, 400);
  assert.equal(
    (await register({ email, password, role: "owner" })).status,
    400,
  );
});
