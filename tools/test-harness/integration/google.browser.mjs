import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright";
import { withApi } from "../src/environment/api.mjs";
import { webOrigin, withWeb } from "../src/environment/web.mjs";

test("CC-BROWSER-002: Google sign-in through the real web proxy", async () => {
  const identity = {
    subject: randomUUID(),
    email: randomUUID() + "@gmail.com",
    authoritativeEmail: true,
  };
  await withApi(
    async () => {
      await withWeb(async () => {
        const browser = await chromium.launch({ headless: true });
        try {
          const context = await browser.newContext({
            serviceWorkers: "block",
          });
          context.setDefaultTimeout(10000);
          let authorizations = 0;
          await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.origin === webOrigin) return route.continue();
            if (
              url.origin !== "https://accounts.google.com" ||
              url.pathname !== "/o/oauth2/v2/auth"
            ) {
              return route.abort();
            }
            authorizations++;
            assert.equal(url.searchParams.get("response_type"), "code");
            assert.equal(url.searchParams.get("code_challenge_method"), "S256");
            assert.equal(url.searchParams.has("client_secret"), false);
            const callback = new URL(url.searchParams.get("redirect_uri"));
            assert.equal(callback.origin, webOrigin);
            assert.equal(callback.pathname, "/v1/auth/google/callback");
            callback.searchParams.set("code", "synthetic-browser-code");
            callback.searchParams.set("state", url.searchParams.get("state"));
            return route.fulfill({
              status: 302,
              headers: { location: callback.href },
            });
          });
          const page = await context.newPage();
          await page.goto(webOrigin);
          await page
            .getByRole("button", { name: "Continue with Google" })
            .click();
          await page
            .getByRole("heading", { name: "Choose a clinic" })
            .waitFor();
          await page.getByText("Signed in as " + identity.email).waitFor();
          const actor = await context.request.get(webOrigin + "/v1/auth/me");
          assert.equal(actor.status(), 200);
          assert.equal((await actor.json()).email, identity.email);
          const clinics = await context.request.get(
            webOrigin + "/v1/organizations",
          );
          assert.deepEqual(await clinics.json(), []);
          const cookies = await context.cookies(webOrigin);
          const session = cookies.find(
            (cookie) => cookie.name === "clearcheck_session",
          );
          assert.ok(session?.httpOnly);
          assert.equal(session.sameSite, "Strict");
          assert.ok(
            !cookies.some((cookie) => cookie.name === "clearcheck_google_flow"),
          );
          await page.getByRole("button", { name: "Sign out" }).click();
          await page.getByRole("heading", { name: "Sign in" }).waitFor();
          assert.equal(
            (await context.request.get(webOrigin + "/v1/auth/me")).status(),
            401,
          );
          assert.equal(authorizations, 1);
          await page.goto(webOrigin + "/v1/auth/google/callback?state=invalid");
          await page
            .getByRole("alert")
            .getByText(/Google sign-in was unsuccessful/)
            .waitFor();
          assert.equal(new URL(page.url()).searchParams.has("auth"), false);
          assert.equal(authorizations, 1);
        } finally {
          await browser.close();
        }
      });
    },
    { appOrigin: webOrigin, port: 3001, googleIdentity: identity },
  );
});
