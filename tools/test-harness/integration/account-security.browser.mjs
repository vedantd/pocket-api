import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright";
import { withApi } from "../src/environment/api.mjs";
import { webOrigin, withWeb } from "../src/environment/web.mjs";

async function contextFor(browser) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  context.setDefaultTimeout(10000);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === webOrigin) return route.continue();
    if (
      url.origin !== "https://accounts.google.com" ||
      url.pathname !== "/o/oauth2/v2/auth"
    ) {
      return route.abort();
    }
    const callback = new URL(url.searchParams.get("redirect_uri"));
    assert.equal(callback.origin, webOrigin);
    assert.equal(callback.pathname, "/v1/auth/google/callback");
    callback.searchParams.set("state", url.searchParams.get("state"));
    callback.searchParams.set("code", "synthetic-browser-code");
    return route.fulfill({
      status: 302,
      headers: { location: callback.href },
    });
  });
  return context;
}

test("CC-BROWSER-003: link Google and revoke another session from account settings", async () => {
  const identity = {
    subject: randomUUID(),
    // Simulated Workspace identity; the test mailbox accepts only .invalid.
    email: randomUUID() + "@workspace.invalid",
    authoritativeEmail: true,
  };
  const password = "Synthetic-" + randomUUID();
  await withApi(
    async (api) => {
      await withWeb(async () => {
        const browser = await chromium.launch({ headless: true });
        try {
          const first = await contextFor(browser);
          const second = await contextFor(browser);
          const page = await first.newPage();
          await page.goto(webOrigin);
          await page.getByRole("button", { name: "Create an account" }).click();
          await page.getByLabel("Email", { exact: true }).fill(identity.email);
          await page
            .getByRole("button", { name: "Send verification code" })
            .click();
          await page
            .getByRole("heading", { name: "Verify your email" })
            .waitFor();
          const token = api.mailbox.takeTestToken(
            identity.email,
            "registration",
          );
          assert.ok(token);
          await page.getByLabel("Registration code").fill(token);
          await page.getByLabel("Password", { exact: true }).fill(password);
          await page
            .getByRole("button", { name: "Complete registration" })
            .click();
          await page.getByRole("heading", { name: "Sign in" }).waitFor();
          await page.getByLabel("Email", { exact: true }).fill(identity.email);
          await page.getByLabel("Password", { exact: true }).fill(password);
          await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
          await page
            .getByRole("heading", { name: "Choose a clinic" })
            .waitFor();
          const original = await (
            await first.request.get(webOrigin + "/v1/auth/me")
          ).json();

          await page.getByRole("button", { name: "Account security" }).click();
          await page.getByLabel("Current password").fill(password);
          await page.getByRole("button", { name: "Connect Google" }).click();
          await page
            .getByRole("button", { name: "Confirm Google connection" })
            .waitFor();
          const methods = await first.request.get(
            webOrigin + "/v1/auth/google/methods",
          );
          assert.deepEqual(await methods.json(), {
            password: true,
            google: false,
          });
          await page
            .getByRole("button", { name: "Confirm Google connection" })
            .click();
          await page.getByText("Google sign-in connected.").waitFor();

          const otherPage = await second.newPage();
          await otherPage.goto(webOrigin);
          await otherPage
            .getByRole("button", { name: "Continue with Google" })
            .click();
          await otherPage
            .getByRole("heading", { name: "Choose a clinic" })
            .waitFor();
          const other = await (
            await second.request.get(webOrigin + "/v1/auth/me")
          ).json();
          assert.equal(other.userId, original.userId);
          assert.notEqual(other.sessionId, original.sessionId);

          const sessions = page.getByRole("region", {
            name: "Active sessions",
          });
          await sessions
            .getByRole("button", { name: "Refresh sessions" })
            .click();
          await sessions
            .getByRole("button", { name: "Sign out all other sessions" })
            .click();
          await sessions
            .getByRole("button", { name: "Confirm revocation" })
            .click();
          await sessions.getByText("Session access revoked.").waitFor();
          assert.equal(
            (await second.request.get(webOrigin + "/v1/auth/me")).status(),
            401,
          );
          assert.equal(
            (await first.request.get(webOrigin + "/v1/auth/me")).status(),
            200,
          );
          assert.equal(await sessions.getByText("Other session").count(), 0);
          await sessions.getByText("Current session").waitFor();
        } finally {
          await browser.close();
        }
      });
    },
    { appOrigin: webOrigin, port: 3001, googleIdentity: identity },
  );
});
