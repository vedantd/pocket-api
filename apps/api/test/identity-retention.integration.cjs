const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { pruneIdentity } = require("../dist/database/prune-identity");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("maintenance login prunes expired state in bounded batches without table access", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "test_maintenance_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_maintenance`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  const maintenance = new Database(runtime.toString());
  t.after(async () => {
    try {
      await maintenance.onApplicationShutdown();
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  await assert.rejects(maintenance.query("SELECT * FROM app.users"), {
    code: "42501",
  });
  await assert.rejects(maintenance.query("DELETE FROM app.sessions"), {
    code: "42501",
  });
  const user = randomUUID();
  const email = user + "@example.invalid";
  const live = randomBytes(32);
  const expired = randomBytes(32);
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [user, email],
  );
  await admin.query(
    `INSERT INTO app.sessions (user_id,token_hash,created_at,expires_at)
     VALUES ($1,$2,now(),now() + interval '1 hour'),
            ($1,$3,now() - interval '2 days',now() - interval '1 day')`,
    [user, live, expired],
  );
  await admin.query(
    `INSERT INTO app.registration_challenges (token_hash,email,created_at,expires_at)
     VALUES ($1,$3,now(),now() + interval '1 hour'),
            ($2,$3,now() - interval '2 days',now() - interval '1 day')`,
    [live, expired, email],
  );
  await admin.query(
    `INSERT INTO app.auth_rate_limits (scope,key_hash,window_start,attempts)
     VALUES ('login_ip',$1,now(),1),
            ('login_ip',$2,now() - interval '2 days',1)`,
    [live, expired],
  );
  // Deterministic over-cap fixture; prior integration tests share this disposable DB.
  await admin.query(
    `INSERT INTO app.registration_challenges (token_hash,email,created_at,expires_at)
     SELECT decode(md5($1 || n::text) || md5(n::text || $1),'hex'),
            $2,now() - interval '2 days',now() - interval '1 day'
     FROM generate_series(1,501) n`,
    [user, email],
  );
  const counts = await pruneIdentity(maintenance);
  assert.equal(counts.challenges, 500);
  assert.ok(counts.sessions >= 1 && counts.sessions <= 500);
  assert.ok(counts.counters >= 1 && counts.counters <= 500);
  const next = await pruneIdentity(maintenance);
  assert.ok(next.challenges >= 2 && next.challenges <= 500);
  for (const table of ["sessions", "registration_challenges"]) {
    assert.equal(
      (
        await admin.query(
          "SELECT 1 FROM app." + table + " WHERE token_hash = $1",
          [live],
        )
      ).rowCount,
      1,
    );
    assert.equal(
      (
        await admin.query(
          "SELECT 1 FROM app." + table + " WHERE token_hash = $1",
          [expired],
        )
      ).rowCount,
      0,
    );
  }
  assert.equal(
    (
      await admin.query(
        "SELECT 1 FROM app.auth_rate_limits WHERE key_hash = $1",
        [live],
      )
    ).rowCount,
    1,
  );
  assert.equal(
    (
      await admin.query(
        "SELECT 1 FROM app.auth_rate_limits WHERE key_hash = $1",
        [expired],
      )
    ).rowCount,
    0,
  );
  // The API group cannot execute the maintenance-only function.
  await assert.rejects(
    admin.transaction(async (client) => {
      await client.query("SET LOCAL ROLE clearcheck_api");
      await client.query("SELECT * FROM app.prune_identity_state()");
    }),
    { code: "42501" },
  );
});
