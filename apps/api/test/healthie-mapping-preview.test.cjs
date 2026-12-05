const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  MappingPreviewStore,
  parseMappingSelection,
} = require("../dist/ehr/providers/healthie/healthie-mapping-preview");

const scope = {
  connectionId: "connection",
  externalOrganizationId: "external",
  credentialReference: "opaque",
};
const candidates = {
  kind: "CANDIDATES",
  payer: { externalPlanId: "plan", sourcePayerId: "payer" },
  appointmentTypes: ["type"],
};

test("mapping preview is minimal, tenant and actor bound, expiring and immutable", () => {
  const store = new MappingPreviewStore();
  const issued = store.issue("owner", "clinic", scope, candidates, 1000);
  assert.deepEqual(Object.keys(issued).sort(), [
    "appointmentTypes",
    "kind",
    "payer",
    "previewId",
  ]);
  issued.appointmentTypes.push("injected");
  assert.deepEqual(
    store.read("owner", "clinic", scope, issued.previewId, 2000),
    candidates,
  );
  assert.equal(
    store.read("other", "clinic", scope, issued.previewId, 2000),
    null,
  );
  assert.equal(
    store.read("owner", "other", scope, issued.previewId, 2000),
    null,
  );
  assert.equal(
    store.read(
      "owner",
      "clinic",
      { ...scope, credentialReference: "different" },
      issued.previewId,
      2000,
    ),
    null,
  );
  assert.equal(
    store.read("owner", "clinic", scope, issued.previewId, 301000),
    null,
  );
  const newer = store.issue("owner", "clinic", scope, candidates, 302000);
  assert.notEqual(newer.previewId, issued.previewId);
  store.clear();
  assert.equal(
    store.read("owner", "clinic", scope, newer.previewId, 303000),
    null,
  );
});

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
