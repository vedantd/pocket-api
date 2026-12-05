import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withPostgres } from "../src/environment/postgres.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  SessionService,
} = require("../../../apps/api/dist/auth/session.service.js");
const {
  GoogleLinkService,
} = require("../../../apps/api/dist/auth/google-link.service.js");
const {
  ExternalIdentityService,
} = require("../../../apps/api/dist/auth/external-identity.service.js");
const {
  OAuthTransactionService,
} = require("../../../apps/api/dist/auth/oauth-transaction.service.js");
const { hashPassword } = require("../../../apps/api/dist/users/password.js");

test("CC-IDENTITY-003: Google linking requires original live session and one-time confirmation", async () => {
  await withPostgres(async (database) => {
    const db = new Database(database.apiUrl);
    const worker = new Database(database.workerUrl);
    const sessions = new SessionService(db, { require: async () => {} });
    const links = new GoogleLinkService(db);
    const identities = new ExternalIdentityService(db);
    const transactions = new OAuthTransactionService(db);
    const password = "synthetic-link-password";
    const identity = {
      subject: randomUUID(),
      email: randomUUID() + "@gmail.com",
      authoritativeEmail: true,
    };
    try {
      const inserted = await db.query(
        "INSERT INTO app.users (email,password_hash,email_verified_at) VALUES ($1,$2,now()) RETURNING id",
        [identity.email, await hashPassword(password)],
      );
      const userId = inserted.rows[0].id;
      const first = await sessions.login(identity.email, password);
      const second = await sessions.login(identity.email, password);
      const actor = await sessions.authenticate(first.token);
      const other = await sessions.authenticate(second.token);
      assert.deepEqual(await links.status(actor), {
        password: true,
        google: false,
      });
      await assert.rejects(sessions.requirePassword(actor, "wrong-password"), {
        status: 401,
      });
      await sessions.requirePassword(actor, password);
      const flow = await transactions.start(actor.sessionId);
      const consumed = await transactions.consume(flow.state, flow.browser);
      assert.equal(consumed.link_session_id, actor.sessionId);
      await assert.rejects(
        links.prepare(actor.sessionId, {
          ...identity,
          email: "other@gmail.com",
        }),
        { status: 401 },
      );
      const proof = await links.prepare(actor.sessionId, identity);
      await assert.rejects(identities.resolveGoogle(identity), { status: 401 });
      await assert.rejects(links.confirm(other, proof), { status: 401 });
      const outcomes = await Promise.allSettled([
        links.confirm(actor, proof),
        links.confirm(actor, proof),
      ]);
      assert.equal(
        outcomes.filter((result) => result.status === "fulfilled").length,
        1,
      );
      assert.equal(
        outcomes.filter((result) => result.status === "rejected").length,
        1,
      );
      assert.equal(await identities.resolveGoogle(identity), userId);
      assert.deepEqual(await links.status(actor), {
        password: true,
        google: true,
      });
      const replacement = { ...identity, subject: randomUUID() };
      const replacementProof = await links.prepare(
        actor.sessionId,
        replacement,
      );
      await assert.rejects(links.confirm(actor, replacementProof), {
        status: 401,
      });
      const pending = await links.prepare(other.sessionId, identity);
      await sessions.revoke(second.token);
      await assert.rejects(links.confirm(other, pending), { status: 401 });
      await assert.rejects(
        worker.query("SELECT * FROM app.google_link_proofs"),
        {
          code: "42501",
        },
      );
    } finally {
      await Promise.all([
        db.onApplicationShutdown(),
        worker.onApplicationShutdown(),
      ]);
    }
  });
});
