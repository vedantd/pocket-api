const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { RateLimiter } = require("../dist/auth/rate-limiter");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("rate counters are atomic across instances, scoped and reset on a new window", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const first = new Database(url);
  const second = new Database(url);
  t.after(() => first.onApplicationShutdown());
  t.after(() => second.onApplicationShutdown());
  const a = new RateLimiter(first);
  const b = new RateLimiter(second);
  const key = randomUUID() + "@example.invalid";
  const hash = createHash("sha256").update(key).digest();
  // Future window pins the concurrency boundary regardless of minute rollover.
  await first.query(
    `INSERT INTO app.auth_rate_limits (scope,key_hash,window_start,attempts)
     VALUES ('login_email',$1,now() + interval '2 minutes',9)`,
    [hash],
  );
  try {
    const results = await Promise.all([
      a.take("login_email", key),
      b.take("login_email", key),
    ]);
    assert.deepEqual(results.sort(), [false, true]);
    await assert.rejects(a.require("login_email", key), { status: 429 });
    assert.equal(await b.take("register_email", key), true);
    await first.query(
      "UPDATE app.auth_rate_limits SET window_start = now() - interval '2 minutes' WHERE scope = 'login_email' AND key_hash = $1",
      [hash],
    );
    assert.equal(await a.take("login_email", key), true);
    const row = await second.query(
      "SELECT attempts FROM app.auth_rate_limits WHERE scope = 'login_email' AND key_hash = $1",
      [hash],
    );
    assert.equal(row.rows[0].attempts, 1);
  } finally {
    await first.query("DELETE FROM app.auth_rate_limits WHERE key_hash = $1", [
      hash,
    ]);
  }
});
