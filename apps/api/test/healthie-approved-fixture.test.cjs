const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  approvedHealthieFixture,
} = require("../dist/ehr/providers/healthie/healthie-approved-fixture");

const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "100",
  HEALTHIE_SYNTHETIC_PATIENT_ID: "200",
};
const args = [
  "100",
  "200",
  "2026-12-05T00:00:00Z",
  "2026-12-19T00:00:00Z",
];

test("approved fixture requires explicit scope and bounded valid UTC window", () => {
  assert.deepEqual(approvedHealthieFixture(env, args), {
    expectedOrganizationId: args[0],
    syntheticPatientId: args[1],
    start: args[2],
    end: args[3],
  });
  for (const patch of [
    { NODE_ENV: "production" },
    { HEALTHIE_SANDBOX_CONFIRMED: "false" },
    { HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "false" },
    { HEALTHIE_SYNTHETIC_ORGANIZATION_ID: undefined },
    { HEALTHIE_SYNTHETIC_PATIENT_ID: "201" },
  ]) {
    assert.throws(() => approvedHealthieFixture({ ...env, ...patch }, args));
  }
  for (const invalid of [
    args.slice(0, 3),
    [...args, "extra"],
    ["101", ...args.slice(1)],
    [args[0], "201", ...args.slice(2)],
    [args[0], args[1], "2026-02-30T00:00:00Z", args[3]],
    [args[0], args[1], args[3], args[2]],
    [args[0], args[1], args[2], "2027-01-06T00:00:00Z"],
    [args[0], args[1], "2026-12-05T00:00:00-05:00", args[3]],
  ]) {
    assert.throws(
      () => approvedHealthieFixture(env, invalid),
      /Explicit approved synthetic Healthie fixture required/,
    );
  }
});
