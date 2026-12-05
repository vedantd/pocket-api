const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  prepareHealthieImport,
} = require("../dist/ehr/providers/healthie/healthie-import-plan");

const patient = {
  externalId: "200",
  active: true,
  firstName: "Synthetic",
  lastName: "Patient",
  dateOfBirth: "1990-02-28",
};
const policy = {
  externalId: "300",
  externalPatientId: "200",
  externalPlanId: "400",
  sourcePayerId: "external-payer",
  sourcePayerName: "Synthetic payer",
  memberId: "TEST-ACTIVE",
  groupNumber: null,
  sourceRelationship: "Self",
  subscriberFirstName: "Synthetic",
  subscriberLastName: "Patient",
  subscriberDateOfBirth: "1990-02-28",
  sourcePriority: "primary",
  effectiveStart: null,
  effectiveEnd: null,
  sourceUpdatedAt: "2026-12-01T12:00:00Z",
};
const appointment = {
  externalId: "500",
  externalPatientId: "200",
  externalTypeId: "600",
  scheduledAt: "2026-12-08T15:00:00Z",
  sourceUpdatedAt: "2026-12-01T12:00:00Z",
  sourceStatus: null,
  providerConfirmed: true,
  clientConfirmed: true,
};
const mapping = {
  externalPlanId: "400",
  sourcePayerId: "external-payer",
  payerId: "MOCK",
  payerName: "Mock payer",
  externalAppointmentTypeId: "600",
  serviceType: "PT",
  timeZone: "America/New_York",
};
const now = new Date("2026-12-05T12:00:00Z");

const scope = {
  connectionId: "connection",
  externalOrganizationId: "100",
  credentialReference: "opaque-secret-reference",
};

function tenant(provider = "mock") {
  return {
    run: async (actor, org, permission, operation) => {
      assert.equal(actor, "actor");
      assert.equal(org, "org");
      assert.equal(permission, "clinic:write");
      return operation({
        query: async (_sql, args) => {
          assert.deepEqual(args, [
            "org",
            scope.connectionId,
            scope.externalOrganizationId,
            scope.credentialReference,
            "400",
            "external-payer",
            "600",
          ]);
          return {
            rows: [
              {
                external_plan_id: mapping.externalPlanId,
                external_payer_id: mapping.sourcePayerId,
                eligibility_provider: provider,
                eligibility_payer_id: provider === "mock" ? "MOCK" : "87726",
                payer_name: mapping.payerName,
                external_type_id: mapping.externalAppointmentTypeId,
                service_type: mapping.serviceType,
                time_zone: mapping.timeZone,
              },
            ],
          };
        },
      });
    },
  };
}

function plan(policies = [policy], visit = appointment, db = tenant()) {
  return prepareHealthieImport(
    db,
    "actor",
    "org",
    scope,
    patient,
    policies,
    visit,
    now,
  );
}

test("import preparation resolves exact tenant mapping and retains revisions", async () => {
  const result = await plan();
  assert.equal(result.kind, "READY");
  assert.equal(result.visit.policy.payerId, "MOCK");
  assert.equal(result.visit.appointment.externalId, "500");
  assert.deepEqual(result.revisions, {
    policy: "2026-12-01T12:00:00.000000000Z",
    appointment: "2026-12-01T12:00:00.000000000Z",
  });
  assert.ok(!JSON.stringify(result).includes(scope.credentialReference));
});

test("import preparation fails closed for unsupported or unversioned data", async () => {
  for (const [policies, visit, db, reason] of [
    [[], appointment, tenant(), "COVERAGE_UNSUPPORTED"],
    [
      [policy, { ...policy, externalId: "301" }],
      appointment,
      tenant(),
      "COVERAGE_UNSUPPORTED",
    ],
    [
      [{ ...policy, externalPatientId: "other" }],
      appointment,
      tenant(),
      "COVERAGE_UNSUPPORTED",
    ],
    [
      [{ ...policy, sourceUpdatedAt: null }],
      appointment,
      tenant(),
      "SOURCE_REVISION_MISSING",
    ],
    [
      [policy],
      { ...appointment, sourceUpdatedAt: "invalid" },
      tenant(),
      "SOURCE_REVISION_MISSING",
    ],
    [
      [policy],
      { ...appointment, scheduledAt: "2026-12-32T15:00:00Z" },
      tenant(),
      "APPOINTMENT_UNSUPPORTED",
    ],
    [
      [policy],
      { ...appointment, scheduledAt: "2026-12-08T24:00:00Z" },
      tenant(),
      "APPOINTMENT_UNSUPPORTED",
    ],
    [
      [policy],
      { ...appointment, sourceStatus: "Cancelled" },
      tenant(),
      "APPOINTMENT_UNSUPPORTED",
    ],
    [
      [policy],
      appointment,
      tenant("stedi"),
      "ELIGIBILITY_PROVIDER_UNSUPPORTED",
    ],
  ]) {
    assert.deepEqual(await plan(policies, visit, db), {
      kind: "REVIEW",
      reason,
    });
  }
});
