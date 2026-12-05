import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import { createClient } from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  SessionService,
} = require("../../../apps/api/dist/auth/session.service.js");
const {
  ExternalIdentityService,
} = require("../../../apps/api/dist/auth/external-identity.service.js");
const {
  OAuthTransactionService,
} = require("../../../apps/api/dist/auth/oauth-transaction.service.js");

test("CC-IDENTITY-001: Google subjects cannot take over existing accounts", async () => {
  await withApi(async (context) => {
    const db = new Database(context.database.apiUrl);
    const worker = new Database(context.database.workerUrl);
    try {
      const identities = new ExternalIdentityService(db);
      const client = createClient(context);
      const existingEmail = await client.register();
      await assert.rejects(
        identities.resolveGoogle({
          subject: randomUUID(),
          email: existingEmail,
          authoritativeEmail: true,
        }),
        { status: 401 },
      );
      const identity = {
        subject: randomUUID(),
        email: randomUUID() + "@gmail.com",
        authoritativeEmail: true,
      };
      const ids = await Promise.all(
        Array.from({ length: 4 }, () => identities.resolveGoogle(identity)),
      );
      assert.ok(ids.every((id) => id === ids[0]));
      await assert.rejects(
        identities.resolveGoogle({ ...identity, subject: randomUUID() }),
        { status: 401 },
      );
      await assert.rejects(
        identities.resolveGoogle({
          ...identity,
          email: "changed@gmail.com",
        }),
        { status: 401 },
      );
      await assert.rejects(
        identities.resolveGoogle({
          ...identity,
          subject: randomUUID(),
          email: "third-party@example.invalid",
          authoritativeEmail: false,
        }),
        { status: 401 },
      );
      const sessions = new SessionService(db, { require: async () => {} });
      await assert.rejects(
        sessions.login(identity.email, "synthetic-password"),
        { status: 401 },
      );
      const { token } = await sessions.issue(ids[0]);
      const actor = await sessions.authenticate(token);
      assert.equal(actor.userId, ids[0]);
      await sessions.revoke(token);
      await assert.rejects(sessions.authenticate(token), { status: 401 });
      await assert.rejects(
        worker.query("SELECT * FROM app.external_identities"),
        {
          code: "42501",
        },
      );
    } finally {
      await db.onApplicationShutdown();
      await worker.onApplicationShutdown();
    }
  });
});

test("CC-IDENTITY-002: OAuth state is browser-bound and redeemed once", async () => {
  await withApi(async (context) => {
    const db = new Database(context.database.apiUrl);
    const owner = new Database(context.database.ownerUrl);
    const worker = new Database(context.database.workerUrl);
    try {
      const transactions = new OAuthTransactionService(db);
      const first = await transactions.start();
      const other = await transactions.start();
      await assert.rejects(transactions.consume(first.state, other.browser), {
        status: 401,
      });
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, () =>
          transactions.consume(first.state, first.browser),
        ),
      );
      const accepted = results.filter(
        (result) => result.status === "fulfilled",
      );
      assert.equal(accepted.length, 1);
      assert.ok(
        results.every(
          (result) =>
            result.status === "fulfilled" || result.reason.status === 401,
        ),
      );
      assert.equal(accepted[0].value.nonce, first.nonce);
      assert.equal(
        createHash("sha256")
          .update(accepted[0].value.verifier)
          .digest("base64url"),
        first.challenge,
      );
      await owner.query(
        "UPDATE app.oauth_transactions SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'",
      );
      await assert.rejects(transactions.consume(other.state, other.browser), {
        status: 401,
      });
      await assert.rejects(
        worker.query("SELECT * FROM app.oauth_transactions"),
        {
          code: "42501",
        },
      );
      await assert.rejects(
        worker.query("SELECT app.prune_oauth_transactions()"),
        { code: "42501" },
      );
      assert.equal(
        (await db.query("SELECT app.prune_oauth_transactions() AS removed"))
          .rows[0].removed,
        1,
      );
    } finally {
      await db.onApplicationShutdown();
      await owner.onApplicationShutdown();
      await worker.onApplicationShutdown();
    }
  });
});
