import assert from "node:assert/strict";
import { test } from "node:test";
import { runIntakePreflight } from "./intake-preflight.mjs";

const now = new Date("2026-12-06T12:00:00Z");
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
  HEALTHIE_INTAKE_WRITE_ENABLED: "true",
  HEALTHIE_INTAKE_STEDI_ENABLED: "true",
  HEALTHIE_LOCAL_HTTP_ENABLED: "true",
  COVERAGE_PROVIDER: "stedi-sandbox",
  STEDI_SANDBOX_CONFIRMED: "true",
  STEDI_API_KEY: "test_synthetic",
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "451652",
  HEALTHIE_INTAKE_STEDI_PLAN_ID: "100",
  HEALTHIE_DEMO_GROUP_ID: "200",
  HEALTHIE_DEMO_SEED_PROVIDER_ID: "300",
  HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: "400",
  HEALTHIE_INTAKE_PREFLIGHT_START: "2026-12-10T00:00:00Z",
  HEALTHIE_INTAKE_PREFLIGHT_END: "2026-12-11T00:00:00Z",
};

function fixture({ coverage = "ACTIVE", slots = true, safe = true } = {}) {
  const calls = [];
  return {
    calls,
    adapters: {
      readHealthieSandboxConfig(config) {
        assert.equal(Object.hasOwn(config, "STEDI_API_KEY"), false);
        return {};
      },
      async discoverHealthieSeedGroup() {
        calls.push("group");
        return {
          kind: "GROUP_FOUND",
          groupId: "200",
          providerId: "300",
          onboardingDisabled: true,
          recurringFormsDisabled: true,
        };
      },
      async inspectHealthieSeedReadiness() {
        calls.push("settings");
        return { kind: "READINESS", patientRemindersDisabled: safe };
      },
      async listHealthieIntakeSlots(config) {
        assert.equal(Object.hasOwn(config, "STEDI_API_KEY"), false);
        calls.push("slots");
        return {
          kind: "SLOTS",
          slots: slots
            ? [{ startsAt: "2026-12-10T02:00:00Z", durationMinutes: 45 }]
            : [],
        };
      },
      async checkStediSandboxCoverage(key, date) {
        assert.equal(key, "test_synthetic");
        assert.equal(date, "2026-12-09");
        calls.push("stedi");
        return coverage;
      },
    },
  };
}

test("missing attestation or unsafe key blocks all provider access", async () => {
  for (const patch of [
    { HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "false" },
    { STEDI_API_KEY: "prod_not_allowed" },
  ]) {
    const h = fixture();
    assert.deepEqual(
      await runIntakePreflight({ ...env, ...patch }, h.adapters, now),
      { kind: "REVIEW", checkpoint: "CONFIGURATION" },
    );
    assert.deepEqual(h.calls, []);
  }
});

test("availability and notification safety precede Stedi dispatch", async () => {
  for (const options of [{ slots: false }, { safe: false }]) {
    const h = fixture(options);
    assert.equal(
      (await runIntakePreflight(env, h.adapters, now)).kind,
      "REVIEW",
    );
    assert.equal(h.calls.includes("stedi"), false);
  }
});

test("actual clinic-local slot date is checked once; uncertain is not success", async () => {
  for (const coverage of ["ACTIVE", "UNCERTAIN"]) {
    const h = fixture({ coverage });
    const result = await runIntakePreflight(env, h.adapters, now);
    assert.equal(
      result.kind,
      coverage === "ACTIVE" ? "PREFLIGHT_PASSED" : "REVIEW",
    );
    assert.equal(result.serviceDate, "2026-12-09");
    assert.deepEqual(h.calls, ["group", "settings", "slots", "stedi"]);
  }
});
