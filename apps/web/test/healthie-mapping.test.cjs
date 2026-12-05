const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  parseMappingPreview,
  previewHealthieMapping,
  confirmHealthieMapping,
} = require("../src/lib/healthie-mapping.ts");

const clinic = "11111111-1111-4111-8111-111111111111";
const fixture = {
  kind: "PREVIEW",
  previewId: "00000000-0000-4000-8000-000000000001",
  payer: { externalPlanId: "plan", sourcePayerId: "payer" },
  appointmentTypes: ["type"],
};

test("mapping preview is minimal and rejects invalid candidate shapes", () => {
  assert.deepEqual(
    parseMappingPreview({ ...fixture, credential: "discarded" }),
    fixture,
  );
  assert.deepEqual(parseMappingPreview({ kind: "REVIEW", reason: "private" }), {
    kind: "REVIEW",
  });
  for (const invalid of [
    { ...fixture, previewId: "invalid" },
    { ...fixture, payer: { externalPlanId: "bad id", sourcePayerId: "x" } },
    { ...fixture, appointmentTypes: [] },
    { ...fixture, appointmentTypes: ["type", "type"] },
    { ...fixture, appointmentTypes: ["bad type"] },
  ]) {
    assert.throws(() => parseMappingPreview(invalid));
  }
});

test("mapping commands use only same-origin scoped explicit selections", async () => {
  const base = "/v1/organizations/" + clinic + "/ehr/healthie/";
  assert.deepEqual(
    await previewHealthieMapping(clinic, undefined, async (url, options) => {
      assert.equal(url, base + "mapping-preview");
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), {});
      return Response.json(fixture);
    }),
    fixture,
  );
  const selection = {
    previewId: fixture.previewId,
    eligibilityProvider: "mock",
    externalAppointmentTypeId: "type",
    serviceType: "PT",
    timeZone: "America/New_York",
  };
  assert.deepEqual(
    await confirmHealthieMapping(
      clinic,
      { ...selection, externalPlanId: "not sent" },
      undefined,
      async (url, options) => {
        assert.equal(url, base + "mapping-confirm");
        assert.equal(options.credentials, "same-origin");
        assert.deepEqual(JSON.parse(options.body), selection);
        return Response.json({ kind: "CONFIRMED" });
      },
    ),
    { kind: "CONFIRMED" },
  );
  await assert.rejects(
    confirmHealthieMapping(clinic, selection, undefined, async () =>
      Response.json({ kind: "unexpected" }),
    ),
  );
});
