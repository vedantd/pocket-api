const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readHealthiePatientPolicies,
} = require("../dist/ehr/providers/healthie/healthie.client");

const config = { apiKey: "synthetic-key" };
const input = { expectedOrganizationId: "100", syntheticPatientId: "200" };
const account = { id: "50", organization_id: "100" };

function fixture() {
  return {
    id: "200",
    organization_id: "100",
    is_patient: true,
    active: true,
    first_name: "Synthetic",
    last_name: "Patient",
    dob: "1990-02-28",
    policies: [
      {
        id: "300",
        user_id: "200",
        num: "TEST-ACTIVE",
        group_num: "TEST-GROUP",
        holder_relationship: "Self",
        holder_first: "Synthetic",
        holder_last: "Patient",
        dob_to_use: "1990-02-28",
        priority_type: "primary",
        effective_start: "2026-01-01T00:00:00Z",
        effective_end: null,
        updated_at: "2026-12-01T12:00:00Z",
        insurance_plan_id: "400",
        insurance_plan: {
          id: "400",
          payer_id: "external-payer",
          payer_name: "Synthetic payer",
        },
      },
    ],
  };
}

function json(data) {
  return new Response(JSON.stringify({ data }), {
    headers: { "content-type": "application/json" },
  });
}

function transport(patient) {
  let calls = 0;
  return async (_url, init) => {
    calls++;
    if (calls === 1) return json({ currentUser: account });
    const body = JSON.parse(init.body);
    assert.deepEqual(body.variables, { patient: "200" });
    assert.match(body.query, /policies\(active: false\)/);
    assert.match(body.query, /or_current_user: false/);
    return json({ currentUser: account, user: patient });
  };
}

test("patient and policy reader preserves source context without payer mapping", async () => {
  const result = await readHealthiePatientPolicies(
    config,
    input,
    transport(fixture()),
  );
  assert.equal(result.kind, "READ");
  assert.deepEqual(result.patient, {
    externalId: "200",
    active: true,
    firstName: "Synthetic",
    lastName: "Patient",
    dateOfBirth: "1990-02-28",
  });
  assert.deepEqual(result.policies[0], {
    externalId: "300",
    externalPatientId: "200",
    externalPlanId: "400",
    sourcePayerId: "external-payer",
    sourcePayerName: "Synthetic payer",
    memberId: "TEST-ACTIVE",
    groupNumber: "TEST-GROUP",
    sourceRelationship: "Self",
    subscriberFirstName: "Synthetic",
    subscriberLastName: "Patient",
    subscriberDateOfBirth: "1990-02-28",
    sourcePriority: "primary",
    effectiveStart: "2026-01-01T00:00:00Z",
    effectiveEnd: null,
    sourceUpdatedAt: "2026-12-01T12:00:00Z",
  });
});

test("inactive or incomplete policy context is preserved for review", async () => {
  const patient = fixture();
  patient.active = false;
  Object.assign(patient.policies[0], {
    priority_type: "inactive",
    num: null,
    insurance_plan_id: null,
    insurance_plan: null,
    effective_end: "2026-02-01T00:00:00Z",
  });
  const result = await readHealthiePatientPolicies(
    config,
    input,
    transport(patient),
  );
  assert.equal(result.kind, "READ");
  assert.equal(result.patient.active, false);
  assert.equal(result.policies[0].sourcePriority, "inactive");
  assert.equal(result.policies[0].memberId, null);
  assert.equal(result.policies[0].sourcePayerId, null);
});

test("patient and policy scope mismatches reject the entire response", async () => {
  for (const mutate of [
    (p) => {
      p.id = "999";
    },
    (p) => {
      p.organization_id = "999";
    },
    (p) => {
      p.policies[0].user_id = "999";
    },
  ]) {
    const patient = fixture();
    mutate(patient);
    assert.deepEqual(
      await readHealthiePatientPolicies(config, input, transport(patient)),
      { kind: "REVIEW", reason: "SCOPE_MISMATCH" },
    );
  }
});

test("malformed patient and insurance context is rejected", async () => {
  for (const mutate of [
    (p) => {
      p.dob = "1990-02-31";
    },
    (p) => {
      p.is_patient = false;
    },
    (p) => {
      p.policies[0].insurance_plan.id = "999";
    },
    (p) => {
      p.policies[0].effective_end = "2025-01-01T00:00:00Z";
    },
    (p) => {
      p.policies[0].effective_start = "2026-02-30T00:00:00Z";
    },
    (p) => {
      p.policies[0].updated_at = "2026-11-31T12:00:00Z";
    },
    (p) => {
      p.policies.push(p.policies[0]);
    },
    (p) => {
      p.policies = Array(26).fill(p.policies[0]);
    },
  ]) {
    const patient = fixture();
    mutate(patient);
    assert.deepEqual(
      await readHealthiePatientPolicies(config, input, transport(patient)),
      { kind: "REVIEW", reason: "INVALID_RESPONSE" },
    );
  }
});
