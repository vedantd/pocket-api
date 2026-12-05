const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  validateVerificationSnapshot,
} = require("../dist/worker/validate-verification-snapshot");

function fixture() {
  const organizationId = randomUUID();
  const subscriber = {
    firstName: "Synthetic",
    lastName: "Patient",
    dateOfBirth: "2000-02-29",
  };
  return {
    organizationId,
    schemaVersion: 1,
    snapshot: {
      clinic: { id: organizationId, name: "Clinic", npi: "1234567893" },
      location: { id: randomUUID(), name: "Main" },
      patient: { id: randomUUID(), revision: 1, ...subscriber },
      policy: {
        id: randomUUID(),
        payerId: "MOCK",
        payerName: "Mock payer",
        memberId: "TEST-1234",
        groupNumber: null,
        relationship: "self",
        subscriber: { ...subscriber },
      },
      appointment: null,
      serviceDate: "2026-12-04",
      serviceType: null,
      kind: "COVERAGE",
    },
  };
}

test("accepts version-one coverage and dependent appointment benefits", () => {
  const claim = fixture();
  assert.deepEqual(validateVerificationSnapshot(claim), claim.snapshot);
  claim.snapshot.kind = "BENEFITS";
  claim.snapshot.serviceType = "PT";
  claim.snapshot.appointment = { id: randomUUID(), revision: 2 };
  claim.snapshot.policy.relationship = "child";
  claim.snapshot.policy.subscriber.firstName = "Synthetic Parent";
  claim.snapshot.policy.groupNumber = "TEST";
  assert.deepEqual(validateVerificationSnapshot(claim), claim.snapshot);
});

test("rejects malformed, unsupported or cross-tenant snapshots without throwing", () => {
  const mutations = [
    (c) => {
      c.schemaVersion = 2;
    },
    (c) => {
      c.snapshot = null;
    },
    (c) => {
      c.snapshot = [];
    },
    (c) => {
      c.snapshot.clinic.id = randomUUID();
    },
    (c) => {
      c.snapshot.clinic.npi = "not-an-npi";
    },
    (c) => {
      c.snapshot.location.id = "invalid";
    },
    (c) => {
      c.snapshot.patient.revision = 0;
    },
    (c) => {
      c.snapshot.patient.dateOfBirth = "2001-02-29";
    },
    (c) => {
      c.snapshot.policy.memberId = "";
    },
    (c) => {
      c.snapshot.policy.subscriber.firstName = "Different";
    },
    (c) => {
      c.snapshot.policy.relationship = "unknown";
    },
    (c) => {
      c.snapshot.policy.groupNumber = 123;
    },
    (c) => {
      c.snapshot.policy.subscriber = [];
    },
    (c) => {
      c.snapshot.policy.unexpected = "synthetic";
    },
    (c) => {
      delete c.snapshot.policy.groupNumber;
    },
    (c) => {
      c.snapshot.serviceDate = "2026-02-30";
    },
    (c) => {
      c.snapshot.serviceType = "DENTAL";
    },
    (c) => {
      c.snapshot.kind = "BENEFITS";
    },
    (c) => {
      c.snapshot.appointment = { id: randomUUID(), revision: 1 };
    },
  ];
  for (const mutate of mutations) {
    const claim = fixture();
    mutate(claim);
    assert.equal(validateVerificationSnapshot(claim), null);
  }
});
