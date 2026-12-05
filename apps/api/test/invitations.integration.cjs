const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { EmailDelivery } = require("../dist/users/email-delivery");
const { registerAccount } = require("./helpers/register.cjs");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("invitations require verified matching identity and cannot elevate existing members", async (t) => {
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
    return {
      email: credentials.email,
      cookie: login.headers.get("set-cookie").split(";")[0],
    };
  }
  const owner = await account();
  const invitee = await account();
  const outsider = await account();
  const created = await post(
    "/organizations",
    { name: "Synthetic invite clinic", npi: "1234567893" },
    owner.cookie,
  );
  assert.equal(created.status, 201);
  const org = await created.json();
  const path = "/organizations/" + org.id + "/invitations";
  const mailbox = app.get(EmailDelivery);
  const invite = async (email, role, cookie = owner.cookie) => {
    const response = await post(path, { email, role }, cookie);
    assert.equal(response.status, 201);
    const data = await response.json();
    assert.equal(data.delivered, true);
    assert.equal(Object.hasOwn(data, "token"), false);
    return mailbox.takeTestToken(email, "invitation");
  };
  assert.equal(
    (await post(path, { email: invitee.email, role: "staff" }, outsider.cookie))
      .status,
    403,
  );
  const first = await invite(invitee.email, "staff");
  assert.equal(
    (await post("/invitations/accept", { token: first })).status,
    401,
  );
  assert.equal(
    (await post("/invitations/accept", { token: first }, outsider.cookie))
      .status,
    400,
  );
  const responses = await Promise.all([
    post("/invitations/accept", { token: first }, invitee.cookie),
    post("/invitations/accept", { token: first }, invitee.cookie),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 400]);
  assert.equal(
    (await responses.find((r) => r.status === 200).json()).role,
    "staff",
  );
  assert.equal(
    (
      await post(
        path,
        { email: outsider.email, role: "viewer" },
        invitee.cookie,
      )
    ).status,
    403,
  );
  const upgrade = await invite(invitee.email, "administrator");
  const accepted = await post(
    "/invitations/accept",
    { token: upgrade },
    invitee.cookie,
  );
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).role, "staff");
  const expired = await invite(outsider.email, "viewer");
  await db.query(
    "UPDATE app.invitations SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE token_hash = $1",
    [createHash("sha256").update(expired).digest()],
  );
  assert.equal(
    (await post("/invitations/accept", { token: expired }, outsider.cookie))
      .status,
    400,
  );
  const previous = await invite(outsider.email, "viewer");
  const latest = await invite(outsider.email, "viewer");
  assert.equal(
    (await post("/invitations/accept", { token: previous }, outsider.cookie))
      .status,
    400,
  );
  assert.equal(
    (
      await post(
        "/invitations/accept",
        { token: latest, password: "overwritten-password" },
        outsider.cookie,
      )
    ).status,
    400,
  );
  assert.equal(
    (await post("/invitations/accept", { token: latest }, outsider.cookie))
      .status,
    200,
  );
  // Cross-clinic recipient caps must serialize across organization locks.
  const another = await post(
    "/organizations",
    { name: "Another clinic", npi: "1234567893" },
    owner.cookie,
  );
  assert.equal(another.status, 201);
  const secondOrg = await another.json();
  const secondPath = "/organizations/" + secondOrg.id + "/invitations";
  const attempts = await Promise.all([
    post(path, { email: invitee.email, role: "viewer" }, owner.cookie),
    post(secondPath, { email: invitee.email, role: "viewer" }, owner.cookie),
  ]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [201, 429]);

  // An administrator may invite staff/viewers, but not administrators.
  await db.query(
    `UPDATE app.organization_memberships m SET role = 'administrator'
     FROM app.users u WHERE u.id = m.user_id AND u.email = $1
       AND m.organization_id = $2`,
    [invitee.email, org.id],
  );
  const fresh = randomUUID() + "@example.invalid";
  assert.equal(
    (await post(path, { email: fresh, role: "administrator" }, invitee.cookie))
      .status,
    403,
  );
  assert.equal(
    (await post(path, { email: fresh, role: "viewer" }, invitee.cookie)).status,
    201,
  );
  const acceptedEvents = await db.query(
    "SELECT count(*)::int AS count FROM app.audit_events WHERE organization_id = $1 AND action = 'INVITATION_ACCEPTED'",
    [org.id],
  );
  assert.equal(acceptedEvents.rows[0].count, 3);
});
