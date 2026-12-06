const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Database } = require("../dist/database/database");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test(
  "a lost checked-out transaction rejects without crashing the pool",
  { timeout: 15000 },
  async (t) => {
    const db = new Database(url);
    const control = new Database(url);
    t.after(async () => {
      await Promise.all([
        db.onApplicationShutdown(),
        control.onApplicationShutdown(),
      ]);
    });

    let lostPid;
    await assert.rejects(
      db.transaction(async (client) => {
        const result = await client.query("SELECT pg_backend_pid() AS pid");
        lostPid = result.rows[0].pid;
        // Do not attach a test error listener: the production transaction
        // boundary must own asynchronous connection errors itself.
        const ended = new Promise((resolve) => client.once("end", resolve));
        const terminated = await control.query(
          "SELECT pg_terminate_backend($1) AS terminated",
          [lostPid],
        );
        assert.equal(terminated.rows[0].terminated, true);
        await ended;
        return "must not be committed";
      }),
      (error) => error instanceof Error,
    );
    const recovered = await db.query("SELECT pg_backend_pid() AS pid, 1 AS ok");
    assert.equal(recovered.rows[0].ok, 1);
    assert.notEqual(recovered.rows[0].pid, lostPid);
    assert.equal(await db.transaction(async () => "recovered"), "recovered");
  },
);
