const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { EmailDelivery } = require("../dist/users/email-delivery");
const { registerAccount } = require("./helpers/register.cjs");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("team administration serializes last-owner changes and revokes access and outstanding invitations", async (t) => {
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
    const me = await (await request("GET", "/auth/me", cookie)).json();
    return { id: me.userId, email: credentials.email, cookie };
  }
  const owner = await account();
  const peer = await account();
  const staff = await account();
  const admin = await account();
  const created = await request("POST", "/organizations", owner.cookie, {
    name: "Team clinic",
    npi: "1234567893",
  });
  assert.equal(created.status, 201);
  const org = await created.json();
  const orgPath = "/organizations/" + org.id;
  const members = orgPath + "/members";
  for (const [user, role] of [
    [peer, "staff"],
    [staff, "staff"],
    [admin, "administrator"],
  ]) {
    await db.query(
      "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,$3)",
      [org.id, user.id, role],
    );
  }
  assert.equal((await request("GET", members, staff.cookie)).status, 403);
  const list = await request("GET", members, admin.cookie);
  assert.equal(list.status, 200);
  assert.equal((await list.json()).members.length, 4);
  assert.equal(
    (
      await request("PATCH", members + "/" + staff.id, staff.cookie, {
        role: "owner",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request("PATCH", members + "/" + staff.id, admin.cookie, {
        role: "administrator",
      })
    ).status,
    403,
  );
  assert.equal(
    (await request("DELETE", members + "/" + owner.id, admin.cookie)).status,
    403,
  );
  assert.equal(
    (await request("DELETE", members + "/" + owner.id, owner.cookie)).status,
    409,
  );
  const invite = await request("POST", orgPath + "/invitations", owner.cookie, {
    email: staff.email,
    role: "viewer",
  });
  assert.equal(invite.status, 201);
  const token = app.get(EmailDelivery).takeTestToken(staff.email, "invitation");
  assert.equal(
    (await request("DELETE", members + "/" + staff.id, admin.cookie)).status,
    204,
  );
  assert.equal((await request("GET", orgPath, staff.cookie)).status, 403);
  assert.equal(
    (await request("POST", "/invitations/accept", staff.cookie, { token }))
      .status,
    400,
  );
  assert.equal(
    (
      await request("PATCH", members + "/" + peer.id, owner.cookie, {
        role: "owner",
      })
    ).status,
    200,
  );
  // Both owners attempt self-demotion concurrently. One must fail.
  const responses = await Promise.all([
    request("PATCH", members + "/" + owner.id, owner.cookie, { role: "staff" }),
    request("PATCH", members + "/" + peer.id, peer.cookie, { role: "staff" }),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const count = await db.query(
    "SELECT count(*)::integer AS count FROM app.organization_memberships WHERE organization_id = $1 AND role = 'owner'",
    [org.id],
  );
  assert.equal(count.rows[0].count, 1);
  const events = await db.query(
    "SELECT action,actor_id,resource_id FROM app.audit_events WHERE organization_id = $1 ORDER BY occurred_at,id",
    [org.id],
  );
  const actions = events.rows.map((event) => event.action);
  assert.equal(actions.filter((a) => a === "ORGANIZATION_CREATED").length, 1);
  assert.equal(actions.filter((a) => a === "INVITATION_CREATED").length, 1);
  assert.equal(actions.filter((a) => a === "MEMBER_REMOVED").length, 1);
  assert.equal(actions.filter((a) => a === "MEMBER_ROLE_CHANGED").length, 2);
  const removal = events.rows.find((e) => e.action === "MEMBER_REMOVED");
  assert.equal(removal.actor_id, admin.id);
  assert.equal(removal.resource_id, staff.id);
});
