const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  assessHealthieStediFixture,
} = require("../dist/ehr/providers/healthie/healthie-stedi-acceptance");

function fixture() {
  const person = {
    firstName: "Jane",
    lastName: "Doe",
    dateOfBirth: "1971-01-01",
  };
  return {
    kind: "BATCH",
    patient: { externalId: "200", active: true, ...person },
    policies: [
      {
        externalId: "300",
        externalPatientId: "200",
        externalPlanId: "plan",
        sourcePayerId: "payer",
        sourcePayerName: "Synthetic UHC",
        memberId: "UHC123456",
        groupNumber: null,
        sourceRelationship: "Self",
        subscriberFirstName: person.firstName,
        subscriberLastName: person.lastName,
        subscriberDateOfBirth: person.dateOfBirth,
        sourcePriority: "primary",
        effectiveStart: null,
        effectiveEnd: null,
        sourceUpdatedAt: "2026-12-01T00:00:00Z",
      },
    ],
    appointments: [
      {
        externalId: "500",
        externalPatientId: "200",
        externalTypeId: "type",
        scheduledAt: "2026-12-11T00:30:00Z",
        sourceUpdatedAt: "2026-12-01T00:00:00Z",
        sourceStatus: null,
        providerConfirmed: true,
        clientConfirmed: true,
      },
    ],
  };
}

const check = (batch, day = "2026-12-10", zone = "America/New_York") =>
  assessHealthieStediFixture(
    batch,
    new Date("2026-12-05T12:00:00Z"),
    day,
    zone,
  );

test("combined acceptance checks importability and the local service date", async () => {
  assert.deepEqual(await check(fixture()), {
    kind: "READY",
    eligibleAppointments: 1,
  });
  for (const [day, zone] of [
    ["2026-12-11", "America/New_York"],
    ["2026-12-10", "UTC"],
    ["2026-12-10", "invalid"],
  ]) {
    assert.deepEqual(await check(fixture(), day, zone), {
      kind: "REVIEW",
      reason: "FIXTURE_NOT_IMPORTABLE",
    });
  }
});

test("nonempty but unusable clinical reads are never accepted", async () => {
  for (const mutate of [
    (b) => {
      b.patient.active = false;
    },
    (b) => {
      b.patient.firstName = "Wrong";
    },
    (b) => {
      b.policies[0].memberId = "wrong";
    },
    (b) => {
      b.policies[0].groupNumber = "unsupported";
    },
    (b) => {
      b.policies[0].sourcePriority = "secondary";
    },
    (b) => {
      b.policies[0].sourceUpdatedAt = null;
    },
    (b) => {
      b.appointments[0].sourceStatus = "Cancelled";
    },
    (b) => {
      b.appointments[0].providerConfirmed = false;
    },
    (b) => {
      b.appointments[0].sourceUpdatedAt = "invalid";
    },
    (b) => {
      b.appointments = [];
    },
  ]) {
    const batch = fixture();
    mutate(batch);
    assert.deepEqual(await check(batch), {
      kind: "REVIEW",
      reason: "FIXTURE_NOT_IMPORTABLE",
    });
  }
});
