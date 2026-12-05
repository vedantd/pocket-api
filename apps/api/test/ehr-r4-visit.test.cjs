const assert = require("node:assert/strict");
const { test } = require("node:test");
const { normalizeR4Visit } = require("../dist/ehr/r4-visit");

const mapping = {
  payerReference: "Organization/synthetic-payer",
  payerId: "MOCK",
  payerName: "Synthetic mock payer",
  serviceSystem: "https://example.invalid/rehab-service",
  serviceCode: "physical-therapy",
  serviceType: "PT",
  timeZone: "America/New_York",
};

function visit() {
  return {
    patient: {
      resourceType: "Patient",
      id: "synthetic-patient",
      active: true,
      name: [{ use: "official", given: ["Synthetic"], family: "Patient" }],
      birthDate: "1990-02-28",
    },
    coverage: {
      resourceType: "Coverage",
      id: "synthetic-policy",
      status: "active",
      beneficiary: { reference: "Patient/synthetic-patient" },
      subscriber: { reference: "Patient/synthetic-patient" },
      subscriberId: "TEST-ACTIVE",
      relationship: {
        coding: [
          {
            system:
              "http://terminology.hl7.org/CodeSystem/subscriber-relationship",
            code: "self",
          },
        ],
      },
      payor: [{ reference: "Organization/synthetic-payer" }],
      order: 1,
    },
    appointment: {
      resourceType: "Appointment",
      id: "synthetic-visit",
      status: "booked",
      start: "2026-12-08T09:30:00-05:00",
      end: "2026-12-08T10:00:00-05:00",
      serviceType: [
        {
          coding: [
            {
              system: mapping.serviceSystem,
              code: mapping.serviceCode,
            },
          ],
        },
      ],
      participant: [
        {
          actor: { reference: "Patient/synthetic-patient" },
          status: "accepted",
        },
      ],
    },
  };
}

test("R4 import preserves external identity and explicit appointment instant", () => {
  const result = normalizeR4Visit(visit(), mapping);
  assert.deepEqual(result, {
    kind: "READY",
    patient: {
      externalId: "synthetic-patient",
      firstName: "Synthetic",
      lastName: "Patient",
      dateOfBirth: "1990-02-28",
    },
    policy: {
      externalId: "synthetic-policy",
      payerId: "MOCK",
      payerName: "Synthetic mock payer",
      memberId: "TEST-ACTIVE",
      relationship: "self",
      priority: 1,
    },
    appointment: {
      externalId: "synthetic-visit",
      scheduledAt: "2026-12-08T14:30:00.000Z",
      timeZone: "America/New_York",
      serviceType: "PT",
    },
  });
});

const cases = [
  [
    "PATIENT_INVALID",
    (input) => {
      input.patient.birthDate = "1990-02-31";
    },
  ],
  [
    "COVERAGE_UNSUPPORTED",
    (input) => {
      input.coverage.beneficiary.reference = "Patient/another-patient";
    },
  ],
  [
    "COVERAGE_UNSUPPORTED",
    (input) => {
      input.coverage.subscriber.reference = "Patient/parent";
    },
  ],
  [
    "COVERAGE_UNSUPPORTED",
    (input) => {
      delete input.coverage.order;
    },
  ],
  [
    "COVERAGE_UNSUPPORTED",
    (input) => {
      input.coverage.period = { end: "2026-12-01" };
    },
  ],
  [
    "COVERAGE_UNSUPPORTED",
    (input) => {
      input.coverage.class = [{ value: "synthetic-group" }];
    },
  ],
  [
    "COVERAGE_UNSUPPORTED",
    (input) => {
      input.coverage.modifierExtension = [{ url: "urn:synthetic:unknown" }];
    },
  ],
  [
    "PATIENT_INVALID",
    (input) => {
      input.patient.birthDate = "9998-01-01";
    },
  ],
  [
    "PAYER_UNMAPPED",
    (input) => {
      input.coverage.payor[0].reference = "Organization/unknown";
    },
  ],
  [
    "APPOINTMENT_UNSUPPORTED",
    (input) => {
      input.appointment.status = "cancelled";
    },
  ],
  [
    "APPOINTMENT_UNSUPPORTED",
    (input) => {
      input.appointment.start = "2026-12-08T09:30:00";
    },
  ],
  [
    "APPOINTMENT_UNSUPPORTED",
    (input) => {
      input.appointment.participant[0].actor.reference = "Patient/wrong";
    },
  ],
  [
    "SERVICE_UNMAPPED",
    (input) => {
      input.appointment.serviceType[0].coding[0].code = "unknown";
    },
  ],
];

for (const [index, [reason, mutate]] of cases.entries()) {
  test("R4 import review case " + index, () => {
    const input = visit();
    mutate(input);
    assert.deepEqual(normalizeR4Visit(input, mapping), {
      kind: "REVIEW",
      reason,
    });
  });
}

test("R4 import rejects an invalid clinic time zone", () => {
  assert.deepEqual(
    normalizeR4Visit(visit(), { ...mapping, timeZone: "America/Invalid" }),
    { kind: "REVIEW", reason: "TIME_ZONE_INVALID" },
  );
});
