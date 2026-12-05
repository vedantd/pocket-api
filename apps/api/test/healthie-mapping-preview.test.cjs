const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  parseMappingSelection,
} = require("../dist/ehr/providers/healthie/healthie-mapping-preview");

test("confirmation only accepts explicit bounded mapping selections", () => {
  const body = {
    previewId: "00000000-0000-4000-8000-000000000001",
    eligibilityProvider: "stedi",
    externalAppointmentTypeId: "type",
    serviceType: "PT",
    timeZone: "America/New_York",
  };
  assert.deepEqual(parseMappingSelection(body), body);
  for (const patch of [
    { externalPlanId: "arbitrary" },
    { patientId: "arbitrary" },
    { eligibilityProvider: "production" },
    { serviceType: "unknown" },
    { previewId: "invalid" },
    { externalAppointmentTypeId: "invalid type" },
    { timeZone: "x".repeat(81) },
  ]) {
    assert.throws(
      () => parseMappingSelection({ ...body, ...patch }),
      (error) => error.getStatus() === 400,
    );
  }
});
