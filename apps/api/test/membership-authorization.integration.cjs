const { test } = require("node:test");
const { registerAccount } = require("./helpers/register.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const {
  TenantAccessGuard,
} = require("../dist/organizations/tenant-access.guard");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("authorization is organization-scoped and membership changes affect existing sessions", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const db = new Database(url);
  t.after(() => db.onApplicationShutdown());
  await db.query("DELETE FROM app.auth_rate_limits");
  const app = await createApplication(
    readEnvironment({ DATABASE_URL: url, NODE_ENV: "test" }),
  );
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const base = "http://127.0.0.1:" + app.getHttpServer().address().port + "/v1";
  const request = (method, path, cookie, body) =>
    fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  async function account() {
    const credentials = {
      email: randomUUID() + "@example.invalid",
      password: "synthetic-test-password",
    };
    await registerAccount(
      app,
      (path, body) => request("POST", "/auth/" + path, null, body),
      credentials,
    );
    const login = await request("POST", "/auth/login", null, credentials);
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const actor = await (await request("GET", "/auth/me", cookie)).json();
    return { cookie, id: actor.userId };
  }
  const owner = await account();
  const viewer = await account();
  const outsider = await account();
  const created = await request("POST", "/organizations", owner.cookie, {
    name: "Synthetic clinic",
    npi: "1234567893",
  });
  assert.equal(created.status, 201);
  const organization = await created.json();
  const path = "/organizations/" + organization.id;
  await db.query(
    "INSERT INTO app.organization_memberships (organization_id, user_id, role) VALUES ($1, $2, 'viewer')",
    [organization.id, viewer.id],
  );
  assert.equal((await request("GET", path, outsider.cookie)).status, 403);
  assert.equal((await request("GET", path, viewer.cookie)).status, 200);
  assert.equal(
    (await request("PATCH", path, viewer.cookie, { name: "Forbidden rename" }))
      .status,
    403,
  );
  assert.equal(
    (await request("PATCH", path, owner.cookie, { name: "Renamed clinic" }))
      .status,
    200,
  );
  assert.equal((await request("GET", path, null)).status, 401);
  assert.equal(
    (await request("GET", "/organizations/not-a-uuid", owner.cookie)).status,
    400,
  );
  await db.query(
    "DELETE FROM app.organization_memberships WHERE organization_id = $1 AND user_id = $2",
    [organization.id, viewer.id],
  );
  assert.equal((await request("GET", path, viewer.cookie)).status, 403);
  const result = await request("GET", path, owner.cookie);
  assert.equal((await result.json()).name, "Renamed clinic");

  // Commit a downgrade immediately after the guard approves.
  const original = TenantAccessGuard.prototype.canActivate;
  t.mock.method(
    TenantAccessGuard.prototype,
    "canActivate",
    async function (context) {
      const allowed = await original.call(this, context);
      await db.query(
        "UPDATE app.organization_memberships SET role = 'viewer' WHERE organization_id = $1 AND user_id = $2",
        [organization.id, owner.id],
      );
      return allowed;
    },
  );
  assert.equal(
    (await request("PATCH", path, owner.cookie, { name: "Stale owner" }))
      .status,
    403,
  );
  assert.equal(
    (
      await db.query("SELECT name FROM app.organizations WHERE id = $1", [
        organization.id,
      ])
    ).rows[0].name,
    "Renamed clinic",
  );
});
