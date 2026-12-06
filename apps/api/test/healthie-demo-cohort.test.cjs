const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  approvedHealthieDemoScope,
  collectHealthieDemoCohort,
} = require("../dist/ehr/providers/healthie/healthie-demo-cohort");

const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  HEALTHIE_DEMO_COHORT_CONFIRMED: "true",
  HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "false",
  COVERAGE_PROVIDER: "mock",
  HEALTHIE_DEMO_GROUP_ID: "demo",
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "org",
};
const start = "2026-12-06T00:00:00Z";
const end = "2026-12-20T00:00:00Z";
const scope = approvedHealthieDemoScope(env, "org", start, end);

test("cohort mode requires sandbox, synthetic group and mock-only attestation", () => {
  for (const override of [
    { NODE_ENV: "production" },
    { HEALTHIE_DEMO_GROUP_ID: "" },
    { HEALTHIE_SANDBOX_CONFIRMED: "false" },
    { HEALTHIE_DEMO_COHORT_CONFIRMED: "false" },
    { HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "true" },
    { COVERAGE_PROVIDER: "stedi-sandbox" },
  ]) {
    assert.throws(() =>
      approvedHealthieDemoScope({ ...env, ...override }, "org", start, end),
    );
  }
  assert.throws(() => approvedHealthieDemoScope(env, "other", start, end));
  assert.throws(() =>
    approvedHealthieDemoScope(env, "org", start, "2027-02-01T00:00:00Z"),
  );
});

function batch(id, appointmentId = "visit-" + id) {
  return {
    kind: "BATCH",
    patient: { externalId: id, active: true },
    policies: [{ externalId: "policy-" + id, externalPatientId: id }],
    appointments: [{ externalId: appointmentId, externalPatientId: id }],
  };
}

test("reads the complete roster with at most three concurrent patient reads", async () => {
  let running = 0;
  let peak = 0;
  const ids = ["1", "2", "3", "4", "5", "6", "7"];
  const result = await collectHealthieDemoCohort({ apiKey: "test" }, scope, {
    roster: async () => ({ kind: "ROSTER", patientIds: ids }),
    batch: async (_, input) => {
      assert.equal(input.expectedGroupId, "demo");
      assert.equal(input.expectedOrganizationId, "org");
      assert.equal(input.start, start);
      assert.equal(input.end, end);
      peak = Math.max(peak, ++running);
      await Promise.resolve();
      running--;
      return batch(input.syntheticPatientId);
    },
  });
  assert.equal(peak, 3);
  assert.deepEqual(result, {
    kind: "COHORT",
    batches: ids.map((id) => batch(id)),
  });
});

test("cohort never returns partial clinical results after a failed read", async () => {
  for (const response of [
    { kind: "REVIEW", reason: "GRAPHQL_REJECTED" },
    batch("foreign"),
    batch("2", "visit-1"),
  ]) {
    const result = await collectHealthieDemoCohort({ apiKey: "test" }, scope, {
      roster: async () => ({ kind: "ROSTER", patientIds: ["1", "2"] }),
      batch: async (_, input) =>
        input.syntheticPatientId === "1" ? batch("1") : response,
    });
    assert.equal(result.kind, "REVIEW");
    assert.equal("batches" in result, false);
  }
});
