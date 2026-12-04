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
  OrganizationsService,
} = require("../dist/organizations/organizations.service");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("organization onboarding creates owner atomically and lists only memberships", async (t) => {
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
  const base = "http://127.0.0.1:" + app.getHttpServer().address().port + "/v1";
  const post = (path, body, cookie) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
  async function account() {
    const credentials = {
      email: randomUUID() + "@example.invalid",
      password: "synthetic-test-password",
    };
    await registerAccount(
      app,
      (path, body) => post("/auth/" + path, body),
      credentials,
    );
    const login = await post("/auth/login", credentials);
    assert.equal(login.status, 200);
    return login.headers.get("set-cookie").split(";")[0];
  }
  const owner = await account();
  const other = await account();
  const input = { name: "Synthetic clinic " + randomUUID(), npi: "1234567893" };
  assert.equal((await post("/organizations", input)).status, 401);
  const response = await post("/organizations", input, owner);
  assert.equal(response.status, 201);
  const first = await response.json();
  assert.equal(first.role, "owner");
  assert.equal(
    (
      await post(
        "/organizations",
        { ...input, name: "Second synthetic clinic" },
        owner,
      )
    ).status,
    201,
  );
  const list = async (cookie) => {
    const result = await fetch(base + "/organizations", {
      headers: { cookie },
    });
    assert.equal(result.status, 200);
    return result.json();
  };
  assert.equal((await list(owner)).length, 2);
  assert.deepEqual(await list(other), []);
  assert.equal(
    (await post("/organizations", { ...input, role: "administrator" }, owner))
      .status,
    400,
  );
  assert.equal(
    (await post("/organizations", { ...input, npi: "123" }, owner)).status,
    400,
  );

  const memberships = await db.query(
    "SELECT role FROM app.organization_memberships WHERE organization_id = $1",
    [first.id],
  );
  assert.equal(memberships.rowCount, 1);
  assert.equal(memberships.rows[0].role, "owner");

  // The creator quota is serialized across concurrent requests.
  for (let i = 0; i < 7; i++) {
    assert.equal((await post("/organizations", input, owner)).status, 201);
  }
  const boundary = await Promise.all([
    post("/organizations", input, owner),
    post("/organizations", input, owner),
  ]);
  assert.deepEqual(boundary.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await list(owner)).length, 10);
});
