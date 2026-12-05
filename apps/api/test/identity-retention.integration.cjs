const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { sweepIdentity } = require("../dist/database/identity-retention");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("maintenance login prunes stale identity records but preserves active records", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const name = "retention_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${name}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_maintenance`,
  );
  const runtime = new URL(url);
  runtime.username = name;
  runtime.password = password;
  const maintenance = new Database(runtime.toString());
  t.after(async () => {
    try {
      await maintenance.onApplicationShutdown();
      await admin.query(`DROP ROLE "${name}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  const email = randomUUID() + "@example.invalid";
  const user = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash) VALUES ($1,$2,'synthetic')",
    [user, email],
  );
  const old = randomBytes(32);
  const active = randomBytes(32);
  await admin.query(
    `INSERT INTO app.registration_challenges (token_hash,email,created_at,expires_at)
     VALUES ($1,$3,now()-interval '3 days',now()-interval '2 days'),
            ($2,$3,now(),now()+interval '15 minutes')`,
    [old, active, email],
  );
  await admin.query(
    `INSERT INTO app.sessions (user_id,token_hash,created_at,expires_at)
     VALUES ($1,$2,now()-interval '9 days',now()-interval '8 days'),
            ($1,$3,now(),now()+interval '12 hours')`,
    [user, old, active],
  );
  await admin.query(
    `INSERT INTO app.auth_rate_limits (scope,key_hash,window_start,attempts)
     VALUES ('login_ip',$1,now()-interval '2 days',1),
            ('login_ip',$2,now(),1)`,
    [old, active],
  );
  await assert.rejects(maintenance.query("SELECT * FROM app.users"), {
    code: "42501",
  });
  const result = await sweepIdentity(maintenance);
  for (const count of Object.values(result)) {
    assert.ok(count >= 1 && count <= 500);
  }
  for (const sql of [
    "SELECT token_hash FROM app.registration_challenges WHERE token_hash IN ($1,$2)",
    "SELECT token_hash FROM app.sessions WHERE token_hash IN ($1,$2)",
    "SELECT key_hash AS token_hash FROM app.auth_rate_limits WHERE key_hash IN ($1,$2)",
  ]) {
    const rows = await admin.query(sql, [old, active]);
    assert.equal(rows.rowCount, 1);
    assert.deepEqual(rows.rows[0].token_hash, active);
  }
});
