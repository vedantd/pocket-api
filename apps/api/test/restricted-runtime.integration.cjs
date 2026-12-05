const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { assertRestrictedApiRole } = require("../dist/database/runtime-role");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { registerAccount } = require("./helpers/register.cjs");
const { EmailDelivery } = require("../dist/users/email-delivery");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("a real restricted login can enroll, authenticate and create clinics without DDL or credential updates", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  // Identifiers and password are locally generated hexadecimal test values.
  const name = "test_api_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${name}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtimeUrl = new URL(url);
  runtimeUrl.username = name;
  runtimeUrl.password = password;
  const db = new Database(runtimeUrl.toString());
  let app;
  t.after(async () => {
    try {
      if (app) await app.close();
      await db.onApplicationShutdown();
      await admin.query(`DROP ROLE "${name}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  await assert.rejects(
    assertRestrictedApiRole(admin),
    /restricted database credentials/,
  );
  await assertRestrictedApiRole(db);
  assert.equal(
    (await db.query("SELECT current_user AS name")).rows[0].name,
    name,
  );
  await assert.rejects(db.query("CREATE TABLE app.forbidden_probe (id int)"), {
    code: "42501",
  });
  await assert.rejects(db.query("UPDATE app.users SET password_hash = 'x'"), {
    code: "42501",
  });
  await admin.query("DELETE FROM app.auth_rate_limits");
  app = await createApplication(
    readEnvironment({
      DATABASE_URL: runtimeUrl.toString(),
      NODE_ENV: "test",
      SWAGGER_ENABLED: "false",
    }),
  );
  await app.listen(0, "127.0.0.1");
  const base = "http://127.0.0.1:" + app.getHttpServer().address().port + "/v1";
  const request = (method, path, body, cookie) =>
    fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const credentials = {
    email: randomUUID() + "@example.invalid",
    password: "synthetic-test-password",
  };
  await registerAccount(
    app,
    (path, body) => request("POST", "/auth/" + path, body),
    credentials,
  );
  const login = await request("POST", "/auth/login", credentials);
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const created = await request(
    "POST",
    "/organizations",
    { name: "Restricted runtime clinic", npi: "1234567893" },
    cookie,
  );
  assert.equal(created.status, 201);
  const organization = await created.json();
  const renamed = await request(
    "PATCH",
    "/organizations/" + organization.id,
    { name: "Renamed restricted clinic" },
    cookie,
  );
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json()).name, "Renamed restricted clinic");
  const invitee = {
    email: randomUUID() + "@example.invalid",
    password: "synthetic-test-password",
  };
  await registerAccount(
    app,
    (path, body) => request("POST", "/auth/" + path, body),
    invitee,
  );
  const inviteeLogin = await request("POST", "/auth/login", invitee);
  assert.equal(inviteeLogin.status, 200);
  const inviteeCookie = inviteeLogin.headers.get("set-cookie").split(";")[0];
  const orgPath = "/organizations/" + organization.id;
  const invite = await request(
    "POST",
    orgPath + "/invitations",
    { email: invitee.email, role: "staff" },
    cookie,
  );
  assert.equal(invite.status, 201);
  const token = app
    .get(EmailDelivery)
    .takeTestToken(invitee.email, "invitation");
  assert.ok(token);
  const accepted = await request(
    "POST",
    "/invitations/accept",
    { token },
    inviteeCookie,
  );
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).role, "staff");
  const list = await request("GET", orgPath + "/members", undefined, cookie);
  assert.equal(list.status, 200);
  const members = (await list.json()).members;
  const member = members.find((item) => item.email === invitee.email);
  assert.ok(member);
  const memberPath = orgPath + "/members/" + member.userId;
  assert.equal(
    (await request("PATCH", memberPath, { role: "viewer" }, cookie)).status,
    200,
  );
  assert.equal(
    (await request("GET", orgPath, undefined, inviteeCookie)).status,
    200,
  );
  assert.equal(
    (await request("DELETE", memberPath, undefined, cookie)).status,
    204,
  );
  assert.equal(
    (await request("GET", orgPath, undefined, inviteeCookie)).status,
    403,
  );
  assert.equal((await request("POST", "/auth/logout", {}, cookie)).status, 204);
  assert.equal(
    (await request("GET", "/auth/me", undefined, cookie)).status,
    401,
  );
});
