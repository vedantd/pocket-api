import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { withApi } from "../src/environment/api.mjs";
import { createClient } from "../src/fixtures/client.mjs";
import { webOrigin, withWeb } from "../src/environment/web.mjs";

const require = createRequire(import.meta.url);
const apiRoot = "../../../apps/api/dist/";
const { Database } = require(apiRoot + "database/database.js");
const { TenantDatabase } = require(apiRoot + "database/tenant-database.js");
const { VerificationsService } = require(
  apiRoot + "verifications/verifications.service.js",
);
const { readHealthieSandboxConfig } = require(
  apiRoot + "ehr/providers/healthie/healthie.client.js",
);
const { approvedHealthieFixture } = require(
  apiRoot + "ehr/providers/healthie/healthie-approved-fixture.js",
);
const { collectHealthieSandboxBatch } = require(
  apiRoot + "ehr/providers/healthie/healthie-read-check.js",
);
const { confirmHealthieMapping } = require(
  apiRoot + "ehr/providers/healthie/healthie-mapping-confirmation.js",
);
const { assessHealthieStediFixture } = require(
  apiRoot + "ehr/providers/healthie/healthie-stedi-acceptance.js",
);
const { syncHealthieSandbox } = require(
  apiRoot + "ehr/providers/healthie/healthie-sync.js",
);
const { selectCoverageProvider } = require(apiRoot + "worker/main.js");
const { processNextCoverage } = require(
  apiRoot + "worker/process-next-coverage.js",
);
const { assertRestrictedWorkerRole } = require(
  apiRoot + "worker/runtime-role.js",
);

let checkpoint = "explicit sandbox authorization";
function requireCheck(condition, label) {
  checkpoint = label;
  if (!condition) throw new Error("Checkpoint refused");
}

async function verifyBrowser(login, clinicId, id) {
  const { chromium } = await import("playwright");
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
      let pageErrors = 0;
      page.on("pageerror", () => {
        pageErrors++;
      });
      await page.goto(webOrigin);
      await page.getByLabel("Email", { exact: true }).fill(login.email);
      await page.getByLabel("Password", { exact: true }).fill(login.password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("navigation", { name: "Workspace" }).waitFor();
      const params = new URLSearchParams({
        clinic: clinicId,
        view: "verifications",
        record: id,
      });
      const resultUrl = webOrigin + "/?" + params.toString();
      await page.goto(resultUrl);
      const detail = page.getByRole("region", { name: "Verification detail" });
      await detail.getByText("STEDI", { exact: true }).waitFor();
      await detail.getByText("2024-06-17", { exact: true }).waitFor();
      await detail.locator('[data-state="ACTIVE"]').waitFor();
      await page.reload();
      await detail.getByText("STEDI", { exact: true }).waitFor();
      await detail.locator('[data-state="ACTIVE"]').waitFor();
      requireCheck(pageErrors === 0, "browser runtime errors");
      const { mkdir } = await import("node:fs/promises");
      const directory = new URL("../test-results/live-demo/", import.meta.url);
      await mkdir(directory, { recursive: true });
      await page.screenshot({
        path: new URL("verified-result.png", directory).pathname,
        fullPage: true,
      });
      console.log("Live persisted result in browser: PASS");
    } finally {
      await browser.close();
    }
  });
}

async function main() {
  requireCheck(
    process.env.CLEARCHECK_LIVE_DEMO === "true" &&
      process.env.HEALTHIE_SANDBOX_CONFIRMED === "true" &&
      process.env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED === "true" &&
      process.env.STEDI_SANDBOX_CONFIRMED === "true",
    "explicit sandbox authorization",
  );
  const env = {
    NODE_ENV: "development",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "451652",
    HEALTHIE_SYNTHETIC_PATIENT_ID: "6919459",
    HEALTHIE_LOCAL_HTTP_ENABLED: "true",
    HEALTHIE_LOCAL_SYNC_ENABLED: "true",
    HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "true",
    COVERAGE_PROVIDER: "stedi-sandbox",
    STEDI_SANDBOX_CONFIRMED: "true",
  };
  const start = "2024-06-10T00:00:00Z";
  const end = "2024-06-24T00:00:00Z";
  const credential = readHealthieSandboxConfig({
    ...env,
    HEALTHIE_API_KEY: process.env.HEALTHIE_API_KEY,
    ...(process.env.HEALTHIE_AUTHORIZATION_SHARD
      ? {
          HEALTHIE_AUTHORIZATION_SHARD:
            process.env.HEALTHIE_AUTHORIZATION_SHARD,
        }
      : {}),
  });
  const fixture = approvedHealthieFixture(env, [
    "451652",
    "6919459",
    start,
    end,
  ]);
  checkpoint = "authenticated Healthie read";
  const batch = await collectHealthieSandboxBatch(credential, fixture);
  requireCheck(batch.kind === "BATCH", "authenticated Healthie read");
  const acceptance = await assessHealthieStediFixture(
    batch,
    new Date(),
    "2024-06-17",
    "America/New_York",
    "cigna",
  );
  requireCheck(
    acceptance.kind === "READY" &&
      acceptance.eligibleAppointments === 1 &&
      batch.appointments.length === 1,
    "exact approved visit",
  );
  console.log("Healthie authenticated clinical read: PASS");
  const browserEnabled = process.env.CLEARCHECK_LIVE_BROWSER === "true";
  const login = {
    email: "harness-" + randomUUID() + "@example.invalid",
    password: "Synthetic-" + randomUUID(),
  };
  checkpoint = "disposable database startup";
  async function scenario(context) {
    const client = createClient(context);
    const outsider = createClient(context);
    await client.register(login);
    await outsider.register();
    const actor = await (await client.request("/v1/auth/me")).json();
    const clinic = await (
      await client.request("/v1/organizations", {
        method: "POST",
        expected: 201,
        body: { name: "Live synthetic acceptance", npi: "1999999984" },
      })
    ).json();
    const api = new Database(context.database.apiUrl);
    const worker = new Database(context.database.workerUrl);
    const owner = new Database(context.database.ownerUrl);
    try {
      checkpoint = "restricted database role";
      await assertRestrictedWorkerRole(worker);
      const tenant = new TenantDatabase(api);
      const verifications = new VerificationsService(tenant);
      checkpoint = "isolated connection binding";
      const scope = await tenant.run(
        actor.userId,
        clinic.id,
        "organization:manage",
        async (c) => {
          const connection = await c.query(
            "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'healthie') RETURNING id",
            [clinic.id],
          );
          const connectionId = connection.rows[0].id;
          const credentialReference = randomUUID();
          const externalOrganizationId = "451652";
          await c.query(
            `INSERT INTO app.ehr_connection_configurations
               (organization_id,connection_id,provider,environment,external_organization_id,credential_reference)
             VALUES ($1,$2,'healthie','sandbox',$3,$4)`,
            [
              clinic.id,
              connectionId,
              externalOrganizationId,
              credentialReference,
            ],
          );
          return { connectionId, credentialReference, externalOrganizationId };
        },
      );
      checkpoint = "observed mapping";
      const mapping = await confirmHealthieMapping(
        tenant,
        actor.userId,
        clinic.id,
        scope,
        batch,
        {
          externalPlanId: "528",
          sourcePayerId: "62308",
          eligibilityProvider: "stedi",
          payerId: "62308",
          payerName: "Synthetic Cigna",
          externalAppointmentTypeId: "802549",
          serviceType: "PT",
          timeZone: "America/New_York",
        },
      );
      requireCheck(mapping.kind === "CONFIRMED", "observed mapping");
      const sync = () =>
        syncHealthieSandbox(
          tenant,
          actor.userId,
          clinic.id,
          { connectionId: scope.connectionId, start, end },
          env,
          async (org, reference) => {
            if (org !== clinic.id || reference !== scope.credentialReference) {
              return null;
            }
            return credential;
          },
          verifications,
          new Date(),
        );
      checkpoint = "authenticated sync and durable queue";
      const first = await sync();
      requireCheck(
        first.kind === "COMPLETE" &&
          first.total === 1 &&
          first.imported === 1 &&
          first.created === 1 &&
          first.review === 0,
        "authenticated sync and durable queue",
      );
      const jobs = await owner.query(
        "SELECT id FROM app.verifications WHERE organization_id = $1 AND execution_state = 'QUEUED'",
        [clinic.id],
      );
      requireCheck(jobs.rowCount === 1, "exactly one queued verification");
      const id = jobs.rows[0].id;
      console.log("Healthie import and durable queue: PASS");
      let calls = 0;
      checkpoint = "restricted live worker";
      const selection = selectCoverageProvider(
        {
          NODE_ENV: "development",
          COVERAGE_PROVIDER: "stedi-sandbox",
          STEDI_SANDBOX_CONFIRMED: "true",
          STEDI_API_KEY: process.env.STEDI_API_KEY,
          WORKER_DATABASE_URL: context.database.workerUrl,
        },
        async (url, options) => {
          if (
            calls !== 0 ||
            url !==
              "https://healthcare.us.stedi.com/2026-06-01/eligibility-check"
          ) {
            throw new Error("Unexpected sandbox dispatch");
          }
          const request = JSON.parse(options.body);
          if (
            request.payerId !== "62308" ||
            request.provider.npi !== "1999999984" ||
            request.subscriber.memberId !== "23456789100" ||
            request.encounter.dates.service.start !== "2024-06-17"
          ) {
            throw new Error("Unexpected synthetic request");
          }
          calls++;
          return fetch(url, { ...options, redirect: "error" });
        },
      );
      requireCheck(
        (await processNextCoverage(worker, selection)) === "COMPLETED" &&
          calls === 1,
        "live Stedi worker completion",
      );
      const path = "/v1/organizations/" + clinic.id + "/verifications/" + id;
      const detail = await (await client.request(path)).json();
      requireCheck(
        detail.coverageState === "ACTIVE" &&
          detail.serviceDate === "2024-06-17" &&
          detail.evidence?.provider === "STEDI",
        "persisted historical coverage",
      );
      const evidence = await owner.query(
        "SELECT provider FROM app.verification_coverage_evidence WHERE organization_id = $1 AND verification_id = $2",
        [clinic.id, id],
      );
      requireCheck(
        evidence.rowCount === 1 && evidence.rows[0].provider === "STEDI",
        "database evidence",
      );
      checkpoint = "tenant isolation";
      await outsider.request(path, { expected: 403 });
      checkpoint = "idempotent source replay";
      const replay = await sync();
      requireCheck(
        replay.kind === "COMPLETE" &&
          replay.created === 0 &&
          (await processNextCoverage(worker, selection)) === "IDLE" &&
          calls === 1,
        "idempotent source replay",
      );
      console.log(
        "Stedi worker, persisted result, tenant isolation and replay: PASS",
      );
      if (browserEnabled) {
        checkpoint = "live persisted browser result";
        await verifyBrowser(login, clinic.id, id);
      }
    } finally {
      await Promise.all([
        api.onApplicationShutdown(),
        worker.onApplicationShutdown(),
        owner.onApplicationShutdown(),
      ]);
    }
  }
  await withApi(
    scenario,
    browserEnabled ? { appOrigin: webOrigin, port: 3001 } : {},
  );
  console.log("LIVE_HISTORICAL_LIFECYCLE_PASS");
}

await main().catch(() => {
  console.error("Live lifecycle stopped at: " + checkpoint);
  process.exitCode = 1;
});
