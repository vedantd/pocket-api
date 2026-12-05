const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeStediCoverage } = require("../dist/worker/stedi-coverage");
const {
  STEDI_SANDBOX_FIXTURE,
} = require("../dist/worker/stedi-sandbox-coverage-provider");

// Constructed response fixtures, not captured payer records. The shape
// follows the redesigned JSON endpoint documented by Stedi.
const f = STEDI_SANDBOX_FIXTURE;
const serviceDate = "2026-12-05";
const person = {
  firstName: f.firstName,
  lastName: f.lastName,
  dateOfBirth: f.dateOfBirth,
};
const snapshot = {
  kind: "COVERAGE",
  clinic: { npi: f.npi },
  patient: person,
  policy: {
    payerId: f.payerId,
    memberId: f.memberId,
    relationship: "self",
    subscriber: person,
  },
  serviceDate,
};

function response(status = "ACTIVE_COVERAGE") {
  return {
    id: "ec_00000000-0000-4000-8000-000000000001",
    payerId: f.payerId,
    subscriber: {
      memberId: f.memberId,
      dateOfBirth: f.dateOfBirth,
      name: { person: { firstName: f.firstName, lastName: f.lastName } },
      dates: { service: { start: serviceDate } },
    },
    plans: [
      {
        benefits: {
          statuses: [{ status, service: { system: "STC", value: "30" } }],
        },
      },
    ],
  };
}

test("STEDI-CONTRACT-001: explicit active/inactive general coverage", () => {
  for (const [status, coverage] of [
    ["ACTIVE_COVERAGE", "ACTIVE"],
    ["INACTIVE", "INACTIVE"],
  ]) {
    const result = normalizeStediCoverage(response(status), snapshot);
    assert.equal(result.kind, "EVIDENCE");
    assert.equal(result.evidence.coverage, coverage);
  }
});

for (const code of ["42", "43", "72", "73", "75", "79", "80"]) {
  test(
    "STEDI-CONTRACT-AAA-" + code + ": payer error is not inactive coverage",
    () => {
      const raw = response();
      raw.errors = [{ code, followupAction: "Please Correct and Resubmit" }];
      assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
        kind: "UNCERTAIN",
      });
    },
  );
}

const cases = [
  [
    "payer mismatch",
    (raw) => {
      raw.payerId = "UNKNOWN";
    },
  ],
  [
    "subscriber mismatch",
    (raw) => {
      raw.subscriber.memberId = "UNKNOWN";
    },
  ],
  [
    "unexpected dependent",
    (raw) => {
      raw.dependent = {};
    },
  ],
  [
    "absent service date",
    (raw) => {
      delete raw.subscriber.dates.service;
    },
  ],
  [
    "historical service date",
    (raw) => {
      raw.subscriber.dates.service.start = "2024-12-05";
    },
  ],
  [
    "conflicting plan dates",
    (raw) => {
      raw.subscriber.dates.plan = { end: "2026-01-01" };
    },
  ],
  [
    "multiple plans",
    (raw) => {
      raw.plans.push(structuredClone(raw.plans[0]));
    },
  ],
  [
    "contradictory coverage statuses",
    (raw) => {
      raw.plans[0].benefits.statuses.push({
        status: "INACTIVE",
        service: { system: "STC", value: "30" },
      });
    },
  ],
  [
    "service-specific evidence only",
    (raw) => {
      raw.plans[0].benefits.statuses[0].service.value = "PT";
    },
  ],
  [
    "copay without coverage status",
    (raw) => {
      raw.plans[0].benefits = {
        coPayment: [{ amount: "15", service: { system: "STC", value: "30" } }],
      };
    },
  ],
  [
    "warning",
    (raw) => {
      raw.warnings = [{ message: "Synthetic warning" }];
    },
  ],
];

for (const [label, mutate] of cases) {
  test("STEDI-CONTRACT: " + label + " remains uncertain", () => {
    const raw = response();
    mutate(raw);
    assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
      kind: "UNCERTAIN",
    });
  });
}
