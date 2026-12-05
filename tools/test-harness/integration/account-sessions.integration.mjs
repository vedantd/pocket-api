import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withApi } from "../src/environment/api.mjs";
import { createClient } from "../src/fixtures/client.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  SessionService,
} = require("../../../apps/api/dist/auth/session.service.js");

test("CC-SESSION-001: session controls are actor-scoped and preserve current session", async () => {
  await withApi(async (context) => {
    const client = createClient(context);
    const outsider = createClient(context);
    await client.register();
    await outsider.register();
    const actor = await (await client.request("/v1/auth/me")).json();
    const foreign = await (await outsider.request("/v1/auth/me")).json();
    const db = new Database(context.database.apiUrl);
    try {
      const sessions = new SessionService(db, { require: async () => {} });
      const second = await sessions.issue(actor.userId);
      const third = await sessions.issue(actor.userId);
      const target = await sessions.authenticate(second.token);
      const path = "/v1/auth/sessions";
      const listed = await (await client.request(path)).json();
      assert.equal(listed.sessions.length, 3);
      assert.equal(listed.sessions[0].id, actor.sessionId);
      assert.equal(listed.sessions[0].current, true);
      assert.equal(listed.truncated, false);
      assert.ok(listed.sessions.every((item) => !("token_hash" in item)));
      assert.ok(!listed.sessions.some((item) => item.id === foreign.sessionId));
      await client.request(path + "/" + foreign.sessionId, {
        method: "DELETE",
        expected: 204,
      });
      await outsider.request("/v1/auth/me");
      await client.request(path + "/" + target.sessionId, {
        method: "DELETE",
        expected: 403,
        headers: { Origin: "https://foreign.example.invalid" },
      });
      assert.equal(
        (await sessions.authenticate(second.token)).userId,
        actor.userId,
      );
      await client.request(path + "/" + target.sessionId, {
        method: "DELETE",
        expected: 204,
      });
      await assert.rejects(sessions.authenticate(second.token), {
        status: 401,
      });
      await client.request(path + "/" + actor.sessionId, {
        method: "DELETE",
        expected: 204,
      });
      await client.request("/v1/auth/me");
      await client.request(path + "/revoke-others", {
        method: "POST",
        expected: 204,
      });
      await assert.rejects(sessions.authenticate(third.token), { status: 401 });
      const remaining = await (await client.request(path)).json();
      assert.equal(remaining.sessions.length, 1);
      assert.equal(remaining.sessions[0].id, actor.sessionId);
      await outsider.request("/v1/auth/me");
    } finally {
      await db.onApplicationShutdown();
    }
  });
});
