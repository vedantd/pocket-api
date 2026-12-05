const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const {
  InvitationsService,
} = require("../dist/organizations/invitations.service");
const { EmailDelivery } = require("../dist/users/email-delivery");
const { readEnvironment } = require("../dist/config/environment");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("rolling clinic and creator invitation limits remain atomic across instances", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const first = new Database(url);
  const second = new Database(url);
  t.after(() => first.onApplicationShutdown());
  t.after(() => second.onApplicationShutdown());
  const owner = randomUUID();
  const clinics = Array.from({ length: 3 }, () => randomUUID());
  await first.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [owner, owner + "@example.invalid"],
  );
  for (const clinic of clinics) {
    await first.query(
      "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Invitation limit probe','1234567893',$2)",
      [clinic, owner],
    );
    await first.query(
      "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,'owner')",
      [clinic, owner],
    );
  }
  const config = readEnvironment({ DATABASE_URL: url, NODE_ENV: "test" });
  const mail = new EmailDelivery(config);
  const otherMail = new EmailDelivery(config);
  const a = new InvitationsService(first, mail);
  const b = new InvitationsService(second, otherMail);
  const seed = (clinic, count, offset = 0) =>
    first.query(
      `INSERT INTO app.invitations
         (organization_id,email,role,token_hash,created_by,expires_at)
       SELECT $1::uuid, $1::uuid::text || '-' || (n + $4::integer)::text || '@example.invalid',
              'viewer', decode(md5($1::uuid::text || ':' || (n + $4::integer)::text) ||
              md5((n + $4::integer)::text || ':' || $1::uuid::text),'hex'),
              $2, now() + interval '48 hours'
       FROM generate_series(1,$3::integer) n`,
      [clinic, owner, count, offset],
    );
  const input = () => ({
    email: randomUUID() + "@example.invalid",
    role: "viewer",
  });
  const status = (result) =>
    result.status === "fulfilled" ? 201 : result.reason.getStatus();

  await seed(clinics[0], 49);
  const clinicRace = await Promise.allSettled([
    a.create(owner, clinics[0], input()),
    b.create(owner, clinics[0], input()),
  ]);
  assert.deepEqual(clinicRace.map(status).sort(), [201, 429]);
  await seed(clinics[1], 49);
  // 99 across the creator; race distinct clinics, distinct recipients.
  const creatorRace = await Promise.allSettled([
    a.create(owner, clinics[1], input()),
    b.create(owner, clinics[2], input()),
  ]);
  assert.deepEqual(creatorRace.map(status).sort(), [201, 429]);
  await assert.rejects(a.create(owner, clinics[2], input()), { status: 429 });
  const count = await first.query(
    "SELECT count(*)::int AS count FROM app.invitations WHERE created_by = $1",
    [owner],
  );
  assert.equal(count.rows[0].count, 100);
  // Moving the seeded timestamps outside the rolling window frees capacity.
  await first.query(
    "UPDATE app.invitations SET created_at = now() - interval '2 days' WHERE created_by = $1",
    [owner],
  );
  const allowed = await a.create(owner, clinics[2], input());
  assert.equal(allowed.delivered, true);
});
