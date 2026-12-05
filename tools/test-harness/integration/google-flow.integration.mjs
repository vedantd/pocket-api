import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { withPostgres } from "../src/environment/postgres.mjs";

const require = createRequire(import.meta.url);
const { createApplication } = require("../../../apps/api/dist/application.js");
const {
  readEnvironment,
} = require("../../../apps/api/dist/config/environment.js");
const {
  GoogleOidcService,
} = require("../../../apps/api/dist/auth/google-oidc.service.js");

test("CC-GOOGLE-001: HTTP callback establishes only an app session", async (t) => {
  await withPostgres(async (database) => {
    const appOrigin = "http://localhost:3000";
    const config = readEnvironment({
      NODE_ENV: "test",
      DATABASE_URL: database.apiUrl,
      APP_ORIGIN: appOrigin,
      SWAGGER_ENABLED: "false",
      GOOGLE_CLIENT_ID: "synthetic.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "synthetic-secret",
    });
    const app = await createApplication(config);
    const identity = {
      subject: randomUUID(),
      email: randomUUID() + "@gmail.com",
      authoritativeEmail: true,
    };
    let exchanges = 0;
    // Only the external network boundary is replaced. The controller, state,
    // database identities, rate limits, session guards and HTTP are real.
    t.mock.method(app.get(GoogleOidcService), "exchange", async () => {
      exchanges++;
      return identity;
    });
    try {
      await app.listen(0, "127.0.0.1");
      const origin = "http://127.0.0.1:" + app.getHttpServer().address().port;
      const status = await fetch(origin + "/v1/auth/google/status");
      assert.deepEqual(await status.json(), { enabled: true });
      const rejected = await fetch(origin + "/v1/auth/google/start", {
        method: "POST",
        headers: { Origin: "https://foreign.example.invalid" },
      });
      assert.equal(rejected.status, 403);
      const start = await fetch(origin + "/v1/auth/google/start", {
        method: "POST",
        headers: { Origin: appOrigin },
      });
      assert.equal(start.status, 200);
      const flow = start.headers.get("set-cookie");
      assert.ok(flow?.startsWith("clearcheck_google_flow="));
      assert.match(flow, /HttpOnly/);
      assert.match(flow, /SameSite=Lax/);
      const cookie = flow.split(";")[0];
      const auth = new URL((await start.json()).authorizationUrl);
      assert.equal(auth.origin, "https://accounts.google.com");
      const callback =
        origin +
        "/v1/auth/google/callback?code=synthetic-code&state=" +
        auth.searchParams.get("state");
      const missingCookie = await fetch(callback, { redirect: "manual" });
      assert.equal(missingCookie.status, 303);
      assert.equal(
        missingCookie.headers.get("location"),
        appOrigin + "/?auth=google-error",
      );
      assert.equal(exchanges, 0);
      const accepted = await fetch(callback, {
        headers: { Cookie: cookie },
        redirect: "manual",
      });
      assert.equal(accepted.status, 303);
      assert.equal(accepted.headers.get("location"), appOrigin + "/");
      const session = accepted.headers
        .getSetCookie()
        .find((value) => value.startsWith("clearcheck_session="));
      assert.ok(session);
      assert.match(session, /HttpOnly/);
      assert.match(session, /SameSite=Strict/);
      const sessionCookie = session.split(";")[0];
      const headers = { Cookie: sessionCookie };
      const me = await fetch(origin + "/v1/auth/me", { headers });
      assert.equal(me.status, 200);
      assert.equal((await me.json()).email, identity.email);
      const clinics = await fetch(origin + "/v1/organizations", { headers });
      assert.deepEqual(await clinics.json(), []);
      const replay = await fetch(callback, {
        headers: { Cookie: cookie },
        redirect: "manual",
      });
      assert.equal(
        replay.headers.get("location"),
        appOrigin + "/?auth=google-error",
      );
      assert.equal(exchanges, 1);
      assert.equal(
        replay.headers
          .getSetCookie()
          .some((value) => value.startsWith("clearcheck_session=")),
        false,
      );
      const logout = await fetch(origin + "/v1/auth/logout", {
        method: "POST",
        headers: { ...headers, Origin: appOrigin },
      });
      assert.equal(logout.status, 204);
      assert.equal(
        (await fetch(origin + "/v1/auth/me", { headers })).status,
        401,
      );
    } finally {
      await app.close();
    }
  });
});
