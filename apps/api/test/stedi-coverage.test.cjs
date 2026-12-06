const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  buildStediCoverageRequest,
  normalizeStediCoverage,
  STEDI_ELIGIBILITY_URL,
} = require("../dist/worker/stedi-coverage");

const patient = {
  firstName: "Synthetic",
  lastName: "Example",
  dateOfBirth: "1990-01-01",
};
const snapshot = {
  kind: "COVERAGE",
  clinic: { npi: "1234567893" },
  patient,
  policy: {
    payerId: "00123",
    memberId: "SYNTHETIC-MEMBER",
    relationship: "self",
    subscriber: patient,
  },
  serviceDate: "2026-12-04",
};

function fixture(status = "ACTIVE_COVERAGE") {
  return {
    id: "ec_12345678-1234-1234-1234-123456789abc",
    payerId: "00123",
    subscriber: {
      memberId: "SYNTHETIC-MEMBER",
      dateOfBirth: "1990-01-01",
      name: { person: { firstName: "SYNTHETIC", lastName: "EXAMPLE" } },
      dates: {
        service: { start: "2026-12-04" },
        plan: { start: "2026-01-01", end: "2026-12-31" },
      },
    },
    plans: [
      {
        benefits: {
          statuses: [{ status, service: { system: "STC", value: "30" } }],
        },
      },
    ],
    x12: "synthetic raw response, never persisted",
  };
}

test("maps minimum subscriber-only coverage request with explicit service date", () => {
  assert.equal(
    STEDI_ELIGIBILITY_URL,
    "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
  );
  assert.deepEqual(buildStediCoverageRequest(snapshot), {
    payerId: "00123",
    provider: { npi: "1234567893" },
    subscriber: {
      memberId: "SYNTHETIC-MEMBER",
      dateOfBirth: "1990-01-01",
      name: { person: { firstName: "Synthetic", lastName: "Example" } },
    },
    encounter: {
      services: [{ system: "STC", value: "30" }],
      dates: { service: { start: "2026-12-04" } },
    },
  });
  assert.equal(
    buildStediCoverageRequest({ ...snapshot, kind: "BENEFITS" }),
    null,
  );
  assert.equal(
    buildStediCoverageRequest({
      ...snapshot,
      policy: { ...snapshot.policy, relationship: "child" },
    }),
    null,
  );
});

test("normalizes explicit status with matching identity and date only", () => {
  for (const [status, coverage] of [
    ["ACTIVE_COVERAGE", "ACTIVE"],
    ["INACTIVE", "INACTIVE"],
  ]) {
    const raw = fixture(status);
    assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
      kind: "EVIDENCE",
      evidence: {
        coverage,
        provider: "STEDI",
        providerReference: raw.id,
        effectiveDate: "2026-01-01",
        terminationDate: "2026-12-31",
      },
    });
  }
});

test("does not infer coverage when payer, identity, dates or status are uncertain", () => {
  const changes = [
    (r) => {
      r.errors = [{ code: "42" }];
    },
    (r) => {
      r.warnings = [{}];
    },
    (r) => {
      r.payerId = "123";
    },
    (r) => {
      r.subscriber.memberId = "DIFFERENT";
    },
    (r) => {
      r.subscriber.dateOfBirth = "1990-01-02";
    },
    (r) => {
      r.subscriber.dates.service.start = "2026-12-03";
    },
    (r) => {
      r.subscriber.dates.plan.end = "2026-11-30";
    },
    (r) => {
      r.subscriber.dates.plan.start = "2026-02-30";
    },
    (r) => {
      r.plans.push(r.plans[0]);
    },
    (r) => {
      r.plans[0].benefits.statuses[0].service.value = "35";
    },
    (r) => {
      r.plans[0].benefits.statuses[0].status = "CANNOT_PROCESS";
    },
    (r) => {
      r.plans[0].benefits.statuses.push({
        status: "INACTIVE",
        service: { system: "STC", value: "30" },
      });
    },
    (r) => {
      r.dependent = {};
    },
    (r) => {
      r.id = "invalid";
    },
  ];
  for (const change of changes) {
    const raw = fixture();
    change(raw);
    assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
      kind: "UNCERTAIN",
    });
  }
  assert.deepEqual(normalizeStediCoverage(null, snapshot), {
    kind: "UNCERTAIN",
  });
});

test("accepts explicit active coverage with a bounded documented date period", () => {
  for (const scope of ["plan", "eligibility", "policy", "benefit"]) {
    const raw = fixture();
    const range = { start: "2026-01-01", end: "2026-12-31" };
    raw.subscriber.dates = {};
    if (scope === "benefit") {
      raw.plans[0].benefits.statuses[0].dates = { benefit: range };
    } else {
      raw.subscriber.dates[scope] = range;
    }
    assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
      kind: "EVIDENCE",
      evidence: {
        coverage: "ACTIVE",
        provider: "STEDI",
        providerReference: raw.id,
        effectiveDate: range.start,
        terminationDate: range.end,
      },
    });
  }
});

test("missing echo still fails closed for incomplete or conflicting evidence", () => {
  for (const change of [
    (r) => {
      r.subscriber.dates = {};
    },
    (r) => {
      r.subscriber.dates.plan = { start: "2026-01-01" };
    },
    (r) => {
      r.subscriber.dates.plan = { end: "2026-12-31" };
    },
    (r) => {
      r.subscriber.dates.plan = { start: "2026-01-01" };
      r.subscriber.dates.policy = { end: "2026-12-31" };
    },
    (r) => {
      r.subscriber.dates.plan.end = "2026-11-30";
    },
    (r) => {
      r.subscriber.dates.eligibility = { start: "2026-12-05" };
    },
    (r) => {
      r.plans[0].benefits.statuses[0].dates = {
        benefit: { end: "2026-11-30" },
      };
    },
    (r) => {
      r.subscriber.dates.service = null;
    },
    (r) => {
      r.subscriber.dates.service = { start: "2026-12-03" };
    },
    (r) => {
      r.plans[0].benefits.statuses[0].status = "INACTIVE";
    },
    (r) => {
      r.subscriber.memberId = "DIFFERENT";
    },
    (r) => {
      r.errors = [{ code: "42" }];
    },
  ]) {
    const raw = fixture();
    delete raw.subscriber.dates.service;
    change(raw);
    assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
      kind: "UNCERTAIN",
    });
  }
});

test("observed start-only sandbox shape preserves dated uncertainty", () => {
  const raw = fixture();
  raw.subscriber.dates = { plan: { start: "2024-01-01" } };
  const diagnostics = [];
  assert.deepEqual(
    normalizeStediCoverage(
      raw,
      { ...snapshot, serviceDate: "2026-12-10" },
      (reason) => diagnostics.push(reason),
    ),
    { kind: "UNCERTAIN" },
  );
  assert.deepEqual(diagnostics, ["SERVICE_DATE_MISSING"]);
});

test("accepts a bounded service interval on the matching status without an echo", () => {
  const raw = fixture();
  raw.subscriber.dates = { plan: { start: "2024-01-01" } };
  raw.plans[0].benefits.statuses[0].dates = {
    service: { start: "2026-12-01", end: "2026-12-31" },
  };
  assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
    kind: "EVIDENCE",
    evidence: {
      coverage: "ACTIVE",
      provider: "STEDI",
      providerReference: raw.id,
      effectiveDate: "2026-12-01",
      terminationDate: "2026-12-31",
    },
  });
});

test("status-specific service dates cannot override contradictory evidence", () => {
  for (const service of [
    null,
    "2026-12-04",
    { start: "2026-12-05", end: "2026-12-31" },
    { start: "2026-01-01", end: "2026-12-03" },
    { start: "2026-02-30", end: "2026-12-31" },
  ]) {
    const raw = fixture();
    raw.plans[0].benefits.statuses[0].dates = { service };
    const diagnostics = [];
    assert.deepEqual(
      normalizeStediCoverage(raw, snapshot, (reason) =>
        diagnostics.push(reason),
      ),
      { kind: "UNCERTAIN" },
    );
    assert.deepEqual(diagnostics, ["DATE_RANGE_INVALID"]);
  }
});

test("partial status-specific date evidence never fabricates a bounded period", () => {
  const raw = fixture();
  raw.subscriber.dates = { plan: { start: "2024-01-01" } };
  raw.plans[0].benefits.statuses[0].dates = {
    service: { end: "2026-12-31" },
  };
  assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
    kind: "UNCERTAIN",
  });
  raw.plans[0].benefits.statuses[0].dates.service.start = "2026-12-01";
  raw.plans[0].benefits.statuses[0].status = "INACTIVE";
  assert.deepEqual(normalizeStediCoverage(raw, snapshot), {
    kind: "UNCERTAIN",
  });
});
