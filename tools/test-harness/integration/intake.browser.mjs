import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { chromium } from "playwright";
import { withApi } from "../src/environment/api.mjs";
import { webOrigin, withWeb } from "../src/environment/web.mjs";
import { createClient } from "../src/fixtures/client.mjs";
import { intakeHealthieFixture } from "../src/fixtures/intake-healthie.mjs";

const require = createRequire(import.meta.url);
const { Database } = require("../../../apps/api/dist/database/database.js");
const {
  TenantDatabase,
} = require("../../../apps/api/dist/database/tenant-database.js");
const {
  selectCoverageProvider,
} = require("../../../apps/api/dist/worker/main.js");
const {
  processNextCoverage,
} = require("../../../apps/api/dist/worker/process-next-coverage.js");

async function runLifecycle(t, uncertain) {
  const startsAt = new Date(
    Math.ceil((Date.now() + 86400000) / 60000) * 60000,
  ).toISOString();
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(startsAt));
  const fixture = intakeHealthieFixture(startsAt);
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://staging-api.gethealthie.com/graphql") {
      return fixture.transport(url, options);
    }
    const destination = new URL(url);
    assert.equal(destination.hostname, "127.0.0.1");
    return originalFetch(url, options);
  });
  await withApi(
    async (api) => {
      const client = createClient(api);
      const outsider = createClient(api);
      const login = {
        email: randomUUID() + "@example.invalid",
        password: "Synthetic-" + randomUUID(),
      };
      await client.register(login);
      await outsider.register();
      const actor = await (await client.request("/v1/auth/me")).json();
      const clinic = await (
        await client.request("/v1/organizations", {
          method: "POST",
          expected: 201,
          body: { name: "Synthetic intake clinic", npi: "1999999984" },
        })
      ).json();
      const db = new Database(api.database.apiUrl);
      const worker = new Database(api.database.workerUrl);
      const owner = new Database(api.database.ownerUrl);
      try {
        const reference = randomUUID();
        await new TenantDatabase(db).run(
          actor.userId,
          clinic.id,
          "organization:manage",
          async (c) => {
            const result = await c.query(
              "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'healthie') RETURNING id",
              [clinic.id],
            );
            const connection = result.rows[0].id;
            await c.query(
              `INSERT INTO app.ehr_connection_configurations
            (organization_id,connection_id,provider,environment,external_organization_id,credential_reference)
            VALUES ($1,$2,'healthie','sandbox','100',$3)`,
              [clinic.id, connection, reference],
            );
            await c.query(
              `INSERT INTO app.ehr_payer_mappings
            (organization_id,connection_id,external_plan_id,external_payer_id,eligibility_provider,eligibility_payer_id,payer_name)
            VALUES ($1,$2,'500','87726','stedi','87726','Synthetic UHC')`,
              [clinic.id, connection],
            );
            await c.query(
              `INSERT INTO app.ehr_service_mappings
            (organization_id,connection_id,external_type_id,service_type,time_zone)
            VALUES ($1,$2,'700','PT','America/New_York')`,
              [clinic.id, connection],
            );
          },
        );
        Object.assign(api.intakeEnv, {
          NODE_ENV: "development",
          HEALTHIE_LOCAL_HTTP_ENABLED: "true",
          HEALTHIE_SANDBOX_CONFIRMED: "true",
          HEALTHIE_API_KEY: "synthetic-key",
          HEALTHIE_LOCAL_ORGANIZATION_ID: clinic.id,
          HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: reference,
          HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "100",
          HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
          HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
          HEALTHIE_INTAKE_WRITE_ENABLED: "true",
          HEALTHIE_INTAKE_SUMMARY_ENABLED: "true",
          HEALTHIE_INTAKE_STEDI_ENABLED: "true",
          HEALTHIE_INTAKE_STEDI_PLAN_ID: "500",
          HEALTHIE_DEMO_GROUP_ID: "200",
          HEALTHIE_DEMO_SEED_PROVIDER_ID: "300",
          HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: "700",
          COVERAGE_PROVIDER: "stedi-sandbox",
          STEDI_SANDBOX_CONFIRMED: "true",
        });
        const base = "/v1/organizations/" + clinic.id + "/ehr/healthie/intake";
        await outsider.request(base, { expected: 403 });
        assert.equal((await (await client.request(base)).json()).kind, "READY");
        await withWeb(async () => {
          const browser = await chromium.launch({ headless: true });
          try {
            const context = await browser.newContext({
              serviceWorkers: "block",
              viewport: { width: 1440, height: 1000 },
            });
            context.setDefaultTimeout(15000);
            await context.route("**/*", (route) =>
              new URL(route.request().url()).origin === webOrigin
                ? route.continue()
                : route.abort(),
            );
            const page = await context.newPage();
            let errors = 0;
            page.on("pageerror", () => {
              errors++;
            });
            await page.goto(webOrigin);
            await page.getByLabel("Email", { exact: true }).fill(login.email);
            await page
              .getByLabel("Password", { exact: true })
              .fill(login.password);
            await page
              .getByRole("button", { name: "Sign in", exact: true })
              .click();
            await page.getByRole("navigation", { name: "Workspace" }).waitFor();
            await page
              .getByRole("button", { name: "Patient intake", exact: true })
              .click();
            await page
              .getByRole("heading", { name: "Patient and insurance" })
              .waitFor();
            await page.getByLabel("Visit date").fill(day);
            await page
              .getByRole("button", { name: "Find Healthie availability" })
              .click();
            await page.locator(".intake-slots button").first().click();
            await page
              .getByRole("button", { name: "Save intake and verify insurance" })
              .click();
            await page
              .getByText("Coverage verification submitted.", { exact: false })
              .waitFor();
            const appointmentId = new URL(page.url()).searchParams.get(
              "record",
            );
            assert.ok(appointmentId);
            assert.deepEqual(fixture.writes, ["patient", "policy"]);
            const statusPath = base + "/appointments/" + appointmentId;
            const status = await (await client.request(statusPath)).json();
            assert.equal(status.verification.executionState, "QUEUED");
            const verificationId = status.verification.id;
            assert.equal(
              await page
                .getByRole("button", { name: "Confirm booking" })
                .isDisabled(),
              true,
            );
            await client.request(base + "/prepare", {
              method: "POST",
              body: { appointmentId },
            });
            assert.deepEqual(fixture.writes, ["patient", "policy"]);
            let calls = 0;
            const provider = selectCoverageProvider(
              {
                NODE_ENV: "development",
                COVERAGE_PROVIDER: "stedi-sandbox",
                STEDI_SANDBOX_CONFIRMED: "true",
                STEDI_API_KEY: "test_synthetic.key",
                WORKER_DATABASE_URL: api.database.workerUrl,
              },
              async (url, options) => {
                assert.equal(
                  url,
                  "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
                );
                const request = JSON.parse(options.body);
                assert.equal(request.payerId, "87726");
                assert.equal(request.subscriber.memberId, "UHC123456");
                assert.equal(request.encounter.dates.service.start, day);
                calls++;
                return Response.json({
                  id: "ec_" + randomUUID(),
                  payerId: "87726",
                  subscriber: {
                    memberId: "UHC123456",
                    dateOfBirth: "1971-01-01",
                    name: { person: { firstName: "Jane", lastName: "Doe" } },
                    ...(uncertain
                      ? {}
                      : { dates: { eligibility: { start: day, end: day } } }),
                  },
                  plans: [
                    {
                      benefits: {
                        statuses: [
                          {
                            status: "ACTIVE_COVERAGE",
                            service: { system: "STC", value: "30" },
                          },
                        ],
                      },
                    },
                  ],
                });
              },
            );
            assert.equal(
              await processNextCoverage(worker, provider),
              uncertain ? "NEEDS_REVIEW" : "COMPLETED",
            );
            assert.equal(await processNextCoverage(worker, provider), "IDLE");
            assert.equal(calls, 1);
            if (uncertain) {
              await page.getByText("Coverage could not be confirmed").waitFor();
              assert.equal(
                await page
                  .getByRole("button", { name: "Confirm booking" })
                  .isDisabled(),
                true,
              );
              assert.equal(
                await page
                  .getByRole("button", { name: "Save verification to chart" })
                  .isDisabled(),
                true,
              );
              await page.reload();
              await page.getByText("Coverage could not be confirmed").waitFor();
              const final = await (await client.request(statusPath)).json();
              assert.equal(final.verification.executionState, "NEEDS_REVIEW");
              assert.equal(final.booking, "NOT_STARTED");
              assert.equal(final.summary, "NOT_STARTED");
              assert.deepEqual(fixture.writes, ["patient", "policy"]);
              assert.equal(errors, 0);
              return;
            }
            await page
              .locator(".intake-result strong")
              .getByText("ACTIVE", { exact: true })
              .waitFor();
            await page
              .getByLabel(
                "I reviewed the coverage result and confirm this visit.",
              )
              .check();
            await page.getByRole("button", { name: "Confirm booking" }).click();
            await page
              .getByText("Appointment confirmed in Healthie.", { exact: true })
              .waitFor();
            await page
              .getByRole("button", { name: "Save verification to chart" })
              .click();
            await page
              .getByText("Private chart summary saved.", { exact: true })
              .waitFor();
            await page.reload();
            await page
              .getByText("Private chart summary saved.", { exact: true })
              .waitFor();
            assert.deepEqual(fixture.writes, [
              "patient",
              "policy",
              "appointment",
              "summary",
            ]);
            const final = await (await client.request(statusPath)).json();
            assert.equal(final.summary, "CONFIRMED");
            assert.equal(final.booking, "CONFIRMED");
            assert.equal(final.verification.id, verificationId);
            await outsider.request(statusPath, { expected: 403 });
            const evidence = await owner.query(
              "SELECT provider FROM app.verification_coverage_evidence WHERE organization_id = $1 AND verification_id = $2",
              [clinic.id, verificationId],
            );
            assert.deepEqual(evidence.rows, [{ provider: "STEDI" }]);
            assert.equal(errors, 0);
          } finally {
            await browser.close();
          }
        });
      } finally {
        await Promise.all([
          db.onApplicationShutdown(),
          worker.onApplicationShutdown(),
          owner.onApplicationShutdown(),
        ]);
      }
    },
    { appOrigin: webOrigin, port: 3001, intakeFixture: true },
  );
}

test("outbound receptionist lifecycle with active provider coverage", (t) =>
  runLifecycle(t, false),
);

test("outbound receptionist lifecycle with uncertain provider coverage", (t) =>
  runLifecycle(t, true),
);
