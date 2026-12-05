const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeHealthieVisit,
} = require("../dist/ehr/providers/healthie/healthie.mapper");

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

function normalize(
  p = patient,
  policies = [policy],
  a = appointment,
  m = mapping,
) {
  return normalizeHealthieVisit(p, policies, a, m, now);
}

test("Healthie maps confirmed synthetic context into canonical visit", () => {
  assert.deepEqual(normalize(), {
    kind: "READY",
    patient: {
      externalId: "200",
      firstName: "Synthetic",
      lastName: "Patient",
      dateOfBirth: "1990-02-28",
    },
    policy: {
      externalId: "300",
      payerId: "MOCK",
      payerName: "Mock payer",
      memberId: "TEST-ACTIVE",
      relationship: "self",
      priority: 1,
    },
    appointment: {
      externalId: "500",
      scheduledAt: "2026-12-08T15:00:00.000Z",
      timeZone: "America/New_York",
      serviceType: "PT",
    },
  });
});

test("Healthie mapper never treats terminal or uncertain visits as booked", () => {
  for (const patch of [
    { sourceStatus: "Cancelled" },
    { sourceStatus: "Occurred" },
    { sourceStatus: "Re-Scheduled" },
    { sourceStatus: "unknown" },
    { providerConfirmed: null },
    { clientConfirmed: false },
    { externalPatientId: "wrong" },
    { scheduledAt: "2026-12-04T15:00:00Z" },
  ]) {
    assert.deepEqual(
      normalize(patient, [policy], { ...appointment, ...patch }),
      {
        kind: "REVIEW",
        reason: "APPOINTMENT_UNSUPPORTED",
      },
    );
  }
});

test("unsupported or ambiguous insurance is not discarded", () => {
  for (const policies of [
    [],
    [policy, { ...policy, externalId: "301" }],
    [{ ...policy, sourcePriority: "secondary" }],
    [{ ...policy, sourcePriority: "inactive" }],
    [{ ...policy, sourceRelationship: "Child" }],
    [{ ...policy, groupNumber: "GROUP" }],
    [{ ...policy, effectiveStart: "2026-01-01T00:00:00Z" }],
    [{ ...policy, effectiveEnd: "2027-01-01T00:00:00Z" }],
    [{ ...policy, subscriberFirstName: "Someone else" }],
    [{ ...policy, externalPatientId: "999" }],
    [{ ...policy, memberId: null }],
  ]) {
    assert.deepEqual(normalize(patient, policies), {
      kind: "REVIEW",
      reason: "COVERAGE_UNSUPPORTED",
    });
  }
});

test("payer and service mapping require exact external identifiers", () => {
  for (const patch of [
    { externalPlanId: "wrong" },
    { sourcePayerId: "wrong" },
  ]) {
    assert.deepEqual(
      normalize(patient, [policy], appointment, { ...mapping, ...patch }),
      { kind: "REVIEW", reason: "PAYER_UNMAPPED" },
    );
  }
  assert.deepEqual(
    normalize(patient, [policy], appointment, {
      ...mapping,
      externalAppointmentTypeId: "wrong",
    }),
    { kind: "REVIEW", reason: "SERVICE_UNMAPPED" },
  );
});
