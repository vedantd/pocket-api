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

function cignaFixture() {
  const b = fixture();
  const person = {
    firstName: "James",
    lastName: "Jones",
    dateOfBirth: "1991-02-02",
  };
  b.patient = { ...b.patient, externalId: "6919459", ...person };
  Object.assign(b.policies[0], {
    externalId: "458640",
    externalPatientId: b.patient.externalId,
    externalPlanId: "528",
    sourcePayerId: "62308",
    memberId: "23456789100",
    subscriberFirstName: person.firstName,
    subscriberLastName: person.lastName,
    subscriberDateOfBirth: person.dateOfBirth,
  });
  Object.assign(b.appointments[0], {
    externalId: "4319313",
    externalPatientId: b.patient.externalId,
    externalTypeId: "802549",
    scheduledAt: "2024-06-17T16:00:00Z",
    sourceStatus: "Scheduled",
  });
  return b;
}

test("historical Cigna preflight is restricted to the approved fixture", async () => {
  const checkCigna = (batch, fixtureName = "cigna") =>
    assessHealthieStediFixture(
      batch,
      new Date("2026-12-05T12:00:00Z"),
      "2024-06-17",
      "America/New_York",
      fixtureName,
    );
  assert.deepEqual(await checkCigna(cignaFixture()), {
    kind: "READY",
    eligibleAppointments: 1,
  });
  assert.equal((await checkCigna(cignaFixture(), "uhc")).kind, "REVIEW");
  for (const mutate of [
    (b) => {
      b.patient.dateOfBirth = "1991-02-03";
    },
    (b) => {
      b.policies[0].externalId = "different";
    },
    (b) => {
      b.policies[0].externalPlanId = "529";
    },
    (b) => {
      b.policies[0].sourcePayerId = "87726";
    },
    (b) => {
      b.policies[0].memberId = "different";
    },
    (b) => {
      b.policies[0].groupNumber = "unsupported";
    },
    (b) => {
      b.appointments[0].externalId = "other";
    },
    (b) => {
      b.appointments[0].scheduledAt = "2024-06-18T16:00:00Z";
    },
    (b) => {
      b.appointments[0].sourceStatus = "Cancelled";
    },
    (b) => {
      b.appointments[0].providerConfirmed = false;
    },
  ]) {
    const batch = cignaFixture();
    mutate(batch);
    assert.equal((await checkCigna(batch)).kind, "REVIEW");
  }
});
