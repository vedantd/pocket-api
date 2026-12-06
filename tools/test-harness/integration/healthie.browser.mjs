import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright";
import { withApi } from "../src/environment/api.mjs";
import { webOrigin, withWeb } from "../src/environment/web.mjs";

async function register(page, mailbox) {
  const email = randomUUID() + "@example.invalid";
  const password = "Synthetic-" + randomUUID();
  await page.goto(webOrigin);
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByRole("heading", { name: "Verify your email" }).waitFor();
  const token = mailbox.takeTestToken(email, "registration");
  assert.ok(token);
  await page.getByLabel("Registration code").fill(token);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Complete registration" }).click();
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Choose a clinic" }).waitFor();
}

test("CC-BROWSER-004: integration interactions preserve confirmed and uncertain outcomes", async () => {
  if (
    process.env.CI !== "true" ||
    process.env.CLEARCHECK_BROWSER !== "disposable-ci-only"
  ) {
    throw new Error("Browser harness requires disposable CI");
  }
  await withApi(
    async (api) => {
      await withWeb(async () => {
        const browser = await chromium.launch({ headless: true });
        try {
          const context = await browser.newContext({ serviceWorkers: "block" });
          context.setDefaultTimeout(10000);
          await context.route("**/*", (route) =>
            new URL(route.request().url()).origin === webOrigin
              ? route.continue()
              : route.abort(),
          );
          const page = await context.newPage();
          let pageErrors = 0;
          let hydrationErrors = 0;
          page.on("console", (message) => {
            if (
              message.type() === "error" &&
              /hydration|did not match|minified react error #(418|423|425)/i.test(
                message.text(),
              )
            ) {
              hydrationErrors++;
            }
          });
          page.on("pageerror", () => {
            pageErrors++;
          });
          await register(page, api.mailbox);
          await page.getByLabel("Clinic name").fill("Synthetic integrations");
          await page.getByLabel("Synthetic NPI").fill("1234567893");
          await page.getByRole("button", { name: "Create clinic" }).click();
          await page
            .getByRole("heading", { name: "Verifications", exact: true })
            .waitFor();
          const clinics = await (
            await context.request.get(webOrigin + "/v1/organizations")
          ).json();
          assert.equal(clinics.length, 1);
          const clinicId = clinics[0].id;
          const path = "/v1/organizations/" + clinicId + "/ehr/healthie";
          await page
            .getByRole("button", { name: "Settings", exact: true })
            .click();
          await page.getByRole("button", { name: "Integrations" }).click();
          const section = page.getByRole("region", { name: "Integrations" });
          await section.getByText("Not enabled", { exact: true }).waitFor();
          assert.equal(
            await section
              .getByRole("button", { name: "Connect Healthie" })
              .count(),
            0,
          );

          // Provider API responses are simulated at the browser boundary.
          // Authentication, workspace routing and default-off behavior above
          // use the real disposable API. No external provider is contacted.
          let registered = false;
          let connections = 0;
          let syncs = 0;
          let readinessReads = 0;
          let stediEnabled = false;
          let release;
          let started;
          const gate = new Promise((resolve) => {
            release = resolve;
          });
          const dispatched = new Promise((resolve) => {
            started = resolve;
          });
          await page.route(webOrigin + path, (route) =>
            route.fulfill({
              json: { kind: registered ? "REGISTERED" : "AVAILABLE" },
            }),
          );
          await page.route(webOrigin + path + "/connect", (route) => {
            assert.equal(route.request().method(), "POST");
            assert.deepEqual(route.request().postDataJSON(), {});
            connections++;
            registered = true;
            return route.fulfill({ json: { kind: "CONNECTED" } });
          });
          await page.route(webOrigin + path + "/sync", async (route) => {
            if (route.request().method() === "GET") {
              readinessReads++;
              return route.fulfill({
                json: { kind: "READY", stediSandboxEnabled: stediEnabled },
              });
            }
            assert.equal(route.request().method(), "POST");
            assert.deepEqual(route.request().postDataJSON(), {});
            syncs++;
            if (syncs === 1) {
              started();
              await gate;
              return route.fulfill({
                json: {
                  kind: "INTERRUPTED",
                  total: 4,
                  imported: 1,
                  created: 1,
                  review: 1,
                  reviewReasons: [{ reason: "CLINICAL_CONFLICT", count: 1 }],
                },
              });
            }
            return route.abort("failed");
          });

          const refresh = section.getByRole("button", {
            name: "Refresh status",
          });
          await refresh.click();
          await section
            .getByRole("button", { name: "Connect Healthie" })
            .click();
          await section.getByText("Registered", { exact: true }).waitFor();
          assert.equal(connections, 1);
          const sync = section.getByRole("button", {
            name: "Sync appointments",
          });
          let previewId = randomUUID();
          let confirmations = 0;
          let previews = 0;
          let confirmMode = "success";
          await page.route(webOrigin + path + "/mapping-preview", (route) => {
            assert.deepEqual(route.request().postDataJSON(), {});
            previews++;
            previewId = randomUUID();
            return route.fulfill({
              json: {
                kind: "PREVIEW",
                previewId,
                payer: { externalPlanId: "plan", sourcePayerId: "payer" },
                appointmentTypes: ["therapy"],
              },
            });
          });
          await page.route(webOrigin + path + "/mapping-confirm", (route) => {
            confirmations++;
            assert.deepEqual(route.request().postDataJSON(), {
              previewId,
              eligibilityProvider: confirmMode === "success" ? "mock" : "stedi",
              externalAppointmentTypeId: "therapy",
              serviceType: "PT",
              timeZone: "America/New_York",
            });
            if (confirmMode === "transport") return route.abort("failed");
            return route.fulfill({
              json:
                confirmMode === "success"
                  ? { kind: "CONFIRMED" }
                  : { kind: "REVIEW", reason: "PREVIEW_EXPIRED" },
            });
          });
          await section
            .getByRole("button", { name: "Discover mappings" })
            .click();
          const confirm = section.getByRole("button", {
            name: "Confirm mappings",
          });
          await confirm.waitFor();
          assert.equal(await confirm.isDisabled(), true);
          assert.equal(await sync.isDisabled(), true);
          assert.equal(await refresh.isDisabled(), true);
          const provider = section.getByRole("combobox", {
            name: "Eligibility provider",
          });
          await provider.click();
          assert.equal(
            await page.getByRole("option", { name: /Stedi UHC/ }).count(),
            0,
          );
          await page
            .getByRole("option", { name: "Mock coverage", exact: true })
            .click();
          async function fillMapping() {
            for (const [label, option] of [
              ["Appointment type", "therapy"],
              ["Therapy discipline", "Physical therapy"],
            ]) {
              await section.getByRole("combobox", { name: label }).click();
              await page
                .getByRole("option", { name: option, exact: true })
                .click();
            }
            await section
              .getByRole("button", { name: /Use Eastern time/ })
              .click();
            assert.equal(
              await section.getByLabel("Clinic time zone").inputValue(),
              "America/New_York",
            );
          }
          await fillMapping();
          const readsBeforeConfirm = readinessReads;
          await confirm.click();
          await section.getByText(/Mappings confirmed/).waitFor();
          assert.equal(confirmations, 1);
          await section.getByText(/Mock coverage only/).waitFor();
          assert.equal(readinessReads, readsBeforeConfirm);

          // A fresh readiness response, not local UI state, gates Stedi.
          stediEnabled = true;
          await section
            .getByRole("button", { name: "Refresh readiness" })
            .click();
          await section.getByText(/Stedi UHC sandbox mappings/).waitFor();
          const discover = section.getByRole("button", {
            name: "Discover mappings",
          });
          for (const mode of ["expired", "transport"]) {
            confirmMode = mode;
            await discover.click();
            await confirm.waitFor();
            await provider.click();
            await page.getByRole("option", { name: /Stedi UHC/ }).click();
            await fillMapping();
            await confirm.click();
            await section
              .getByText(
                mode === "expired"
                  ? /Mappings were not confirmed/
                  : /Mapping confirmation could not be verified/,
              )
              .waitFor();
            assert.equal(await confirm.count(), 0);
            assert.equal(
              await section.getByText(/Mappings confirmed/).count(),
              0,
            );
            await section.getByText(/Stedi UHC sandbox mappings/).waitFor();
          }
          assert.equal(confirmations, 3);
          await discover.click();
          await confirm.waitFor();
          await section.getByRole("button", { name: "Cancel mapping" }).click();
          await section.getByText(/Stedi UHC sandbox mappings/).waitFor();
          assert.equal(confirmations, 3);
          assert.equal(previews, 4);
          await sync.click();
          await dispatched;
          try {
            assert.equal(await refresh.isDisabled(), true);
            assert.equal(
              await section
                .getByRole("button", { name: "Synchronizing…" })
                .isDisabled(),
              true,
            );
            assert.equal(
              await section
                .getByRole("button", { name: "Refresh readiness" })
                .isDisabled(),
              true,
            );
            assert.equal(syncs, 1);
          } finally {
            release();
          }
          await section.getByText("Synchronization interrupted").waitFor();
          await section.getByText("Unconfirmed", { exact: true }).waitFor();
          await section
            .getByText(/Clinical data or automatic coverage conflicts/)
            .waitFor();
          assert.equal(await sync.isDisabled(), true);
          await refresh.click();
          await section.getByText("Registered", { exact: true }).waitFor();
          await section.getByText("Synchronization interrupted").waitFor();
          await section
            .getByRole("button", { name: "Refresh readiness" })
            .click();
          await sync.click();
          await section.getByText(/Synchronization not confirmed/).waitFor();
          assert.equal(await sync.isDisabled(), true);
          assert.equal(syncs, 2);
          assert.equal(
            await section
              .getByText("Synchronization completed", { exact: true })
              .count(),
            0,
          );
          await section
            .getByRole("button", { name: "View appointments" })
            .click();
          await page.waitForURL(
            (url) => url.searchParams.get("view") === "appointments",
          );
          assert.equal(
            new URL(page.url()).searchParams.get("clinic"),
            clinicId,
          );
          await page.goBack();
          await section.getByText("Registered", { exact: true }).waitFor();
          await page.reload();
          await section.getByText("Registered", { exact: true }).waitFor();
          assert.equal(hydrationErrors, 0);
          assert.equal(pageErrors, 0);
        } finally {
          await browser.close();
        }
      });
    },
    { appOrigin: webOrigin, port: 3001 },
  );
});
