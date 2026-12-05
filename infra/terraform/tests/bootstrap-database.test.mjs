import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { roles, scramVerifier, createRoles } from "../bootstrap-database.mjs";
const require = createRequire(
  new URL("../../../apps/api/package.json", import.meta.url),
);
const { Client } = require("pg");

test("generated SCRAM verifier uses a random salt and rejects invalid input", () => {
  const password = "a".repeat(64);
  assert.notEqual(scramVerifier(password), scramVerifier(password));
  assert.throws(() => scramVerifier("weak"));
});

test("disposable PostgreSQL 16 bootstrap authenticates each login and refuses replay", async () => {
  assert.equal(process.env.CLEARCHECK_BOOTSTRAP_TEST, "disposable-ci-only");
  const config = {
    host: "127.0.0.1",
    port: 5432,
    database: "clearcheck_bootstrap_test",
    user: "bootstrap_test",
    password: "synthetic_test_only",
  };
  const owner = new Client(config);
  await owner.connect();
  try {
    for (const { group } of roles)
      await owner.query(
        `CREATE ROLE ${group} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
      );
    const passwords = Object.fromEntries(
      roles.map(({ login }) => [login, randomBytes(32).toString("hex")]),
    );
    const verifiers = Object.fromEntries(
      roles.map(({ login }) => [login, scramVerifier(passwords[login])]),
    );
    await createRoles(owner, verifiers);
    for (const { login, group, cap } of roles) {
      const client = new Client({
        ...config,
        user: login,
        password: passwords[login],
      });
      await client.connect();
      try {
        const {
          rows: [row],
        } = await client.query(
          `SELECT rolconnlimit, NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS restricted,
          pg_has_role(current_user, $1, 'USAGE') AS allowed FROM pg_roles WHERE rolname=current_user`,
          [group],
        );
        assert.deepEqual(row, {
          rolconnlimit: cap,
          restricted: true,
          allowed: true,
        });
        for (const other of roles.filter((r) => r.group !== group)) {
          const result = await client.query(
            "SELECT pg_has_role(current_user, $1, 'MEMBER') AS allowed",
            [other.group],
          );
          assert.equal(result.rows[0].allowed, false);
        }
      } finally {
        await client.end();
      }
    }
    await assert.rejects(createRoles(owner, verifiers), /pre-existing logins/);
    // Replay failure must preserve existing credentials and memberships.
    const again = new Client({
      ...config,
      user: roles[0].login,
      password: passwords[roles[0].login],
    });
    await again.connect();
    await again.end();
  } finally {
    await owner.end();
  }
});
