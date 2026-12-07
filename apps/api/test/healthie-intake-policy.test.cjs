const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  dispatchHealthieIntakePolicyOnce,
  reconcileHealthieIntakePolicy,
} = require("../dist/ehr/providers/healthie/healthie.client.js");

const patient = {
  operationId: "12345678-1234-4123-8123-123456789abc",
  firstName: "Avery",
  dateOfBirth: "1990-01-01",
};
const input = {
  patient,
  externalPatientId: "400",
  externalPlanId: "500",
  memberId: "TEST-ACTIVE",
};
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_API_KEY: "synthetic-key",
  HEALTHIE_INTAKE_WRITE_ENABLED: "true",
  HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "100",
  HEALTHIE_DEMO_GROUP_ID: "200",
  HEALTHIE_DEMO_SEED_PROVIDER_ID: "300",
  HEALTHIE_DEMO_SEED_PLAN_A: "500",
};
const currentUser = { id: "300", organization_id: "100" };
const remotePatient = {
  id: "400",
  organization_id: "100",
  user_group_id: "200",
  record_identifier: "CC-INTAKE-" + patient.operationId,
  is_patient: true,
  active: true,
  skipped_email: true,
  first_name: patient.firstName,
  last_name: "Demo",
  dob: patient.dateOfBirth,
};
const remotePolicy = {
  id: "600",
  user_id: "400",
  num: "TEST-ACTIVE",
  group_num: null,
  holder_relationship: "Self",
  holder_first: "Avery",
  holder_last: "Demo",
  dob_to_use: "1990-01-01",
  priority_type: "primary",
  effective_start: null,
  effective_end: null,
  updated_at: null,
  insurance_plan_id: "500",
  insurance_plan: { id: "500", payer_id: "mock", payer_name: "Synthetic" },
};

function harness({
  initial = [],
  mode = "success",
  roster = [remotePatient],
  person = remotePatient,
  policy = remotePolicy,
} = {}) {
  const policies = [...initial];
  let writes = 0;
  const response = (data) => Response.json({ data });
  return {
    get writes() {
      return writes;
    },
    async transport(url, options) {
      assert.equal(url, "https://staging-api.gethealthie.com/graphql");
      const { query, variables } = JSON.parse(options.body);
      if (query.includes("ClearCheckSeedGroupDiscovery")) {
        return response({
          currentUser,
          userGroups: {
            nodes: [
              {
                id: "200",
                name: "ClearCheck Synthetic Demo",
                users_count: roster.length,
                onboarding_flow_id: null,
                recurring_forms_count: 0,
                user: currentUser,
              },
            ],
            page_info: { has_next_page: false },
          },
        });
      }
      if (query.includes("ClearCheckIntakeRoster")) {
        return response({
          currentUser,
          users: {
            nodes: roster,
            page_info: { has_next_page: false, end_cursor: null },
          },
        });
      }
      if (query.includes("query ClearCheckConnection")) {
        return response({ currentUser });
      }
      if (query.includes("query ClearCheckPatientPolicies")) {
        assert.equal(variables.patient, "400");
        return response({
          currentUser,
          user: { ...person, policies },
        });
      }
      assert.match(query, /mutation ClearCheckAddSeedPolicy/);
      writes++;
      assert.deepEqual(variables.input, {
        id: "400",
        policies: [
          {
            insurance_plan_id: policy.insurance_plan_id,
            num: policy.num,
            holder_relationship: "Self",
            holder_first: policy.holder_first,
            holder_last: policy.holder_last,
            holder_dob: policy.dob_to_use,
            priority_type: "primary",
          },
        ],
      });
      if (mode === "unconfirmed") throw new Error("timeout");
      policies.push(policy);
      if (mode === "lost-response") throw new Error("timeout");
      return response({ updateClient: { user: person, messages: [] } });
    },
  };
}

test("policy write is independently confirmed; reconciliation does not write", async () => {
  const h = harness();
  const expected = { kind: "CONFIRMED", externalPolicyId: "600" };
  assert.deepEqual(
    await dispatchHealthieIntakePolicyOnce(env, input, h.transport),
    expected,
  );
  assert.deepEqual(
    await reconcileHealthieIntakePolicy(env, input, h.transport),
    expected,
  );
  assert.equal(h.writes, 1);
});

test("committed policy with lost response is reconciled", async () => {
  const h = harness({ mode: "lost-response" });
  assert.equal(
    (await dispatchHealthieIntakePolicyOnce(env, input, h.transport)).kind,
    "CONFIRMED",
  );
  assert.equal(h.writes, 1);
});

test("unconfirmed policy cannot be retried by reconciliation", async () => {
  const h = harness({ mode: "unconfirmed" });
  const expected = { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" };
  assert.deepEqual(
    await dispatchHealthieIntakePolicyOnce(env, input, h.transport),
    expected,
  );
  assert.deepEqual(
    await reconcileHealthieIntakePolicy(env, input, h.transport),
    expected,
  );
  assert.equal(h.writes, 1);
});

test("existing conflicting or multiple policies prohibit mutation", async () => {
  for (const initial of [
    [{ ...remotePolicy, num: "TEST-INACTIVE" }],
    [remotePolicy, { ...remotePolicy, id: "601" }],
  ]) {
    const h = harness({ initial });
    assert.deepEqual(
      await dispatchHealthieIntakePolicyOnce(env, input, h.transport),
      { kind: "REVIEW", reason: "POLICY_CONFLICT" },
    );
    assert.equal(h.writes, 0);
  }
});

test("unapproved plan and member are rejected before network access", async () => {
  const forbidden = async () => assert.fail("unexpected network access");
  for (const patch of [
    { externalPlanId: "999" },
    { memberId: "unapproved-member" },
  ]) {
    assert.deepEqual(
      await dispatchHealthieIntakePolicyOnce(
        env,
        { ...input, ...patch },
        forbidden,
      ),
      { kind: "REVIEW", reason: "INVALID_INPUT" },
    );
  }
});

test("unconfirmed patient marker prohibits policy mutation", async () => {
  const h = harness({ roster: [] });
  assert.deepEqual(
    await dispatchHealthieIntakePolicyOnce(env, input, h.transport),
    { kind: "REVIEW", reason: "PATIENT_UNCONFIRMED" },
  );
  assert.equal(h.writes, 0);
});

const stediEnv = {
  ...env,
  HEALTHIE_LOCAL_HTTP_ENABLED: "true",
  HEALTHIE_INTAKE_STEDI_ENABLED: "true",
  HEALTHIE_INTAKE_STEDI_PLAN_ID: "501",
  COVERAGE_PROVIDER: "stedi-sandbox",
  STEDI_SANDBOX_CONFIRMED: "true",
};
const stediPatient = {
  ...patient,
  firstName: "Jane",
  lastName: "Doe",
  dateOfBirth: "1971-01-01",
};
const stediInput = {
  ...input,
  patient: stediPatient,
  externalPlanId: "501",
  memberId: "UHC123456",
};
const stediPerson = {
  ...remotePatient,
  first_name: stediPatient.firstName,
  last_name: stediPatient.lastName,
  dob: stediPatient.dateOfBirth,
};
const stediPolicy = {
  ...remotePolicy,
  num: stediInput.memberId,
  holder_first: stediPatient.firstName,
  holder_last: stediPatient.lastName,
  dob_to_use: stediPatient.dateOfBirth,
  insurance_plan_id: "501",
  insurance_plan: {
    id: "501",
    payer_id: "87726",
    payer_name: "UnitedHealthcare",
  },
};

test("published Stedi patient and policy survive writeback and replay", async () => {
  const h = harness({
    roster: [stediPerson],
    person: stediPerson,
    policy: stediPolicy,
  });
  const expected = { kind: "CONFIRMED", externalPolicyId: "600" };
  assert.deepEqual(
    await dispatchHealthieIntakePolicyOnce(stediEnv, stediInput, h.transport),
    expected,
  );
  assert.deepEqual(
    await reconcileHealthieIntakePolicy(stediEnv, stediInput, h.transport),
    expected,
  );
  assert.equal(h.writes, 1);
});

test("Stedi writeback refuses non-published identity or disabled gate", async () => {
  const forbidden = async () => assert.fail("unexpected network access");
  for (const [config, request] of [
    [{ ...stediEnv, HEALTHIE_INTAKE_STEDI_ENABLED: "false" }, stediInput],
    [{ ...stediEnv, STEDI_SANDBOX_CONFIRMED: "false" }, stediInput],
    [stediEnv, { ...stediInput, patient }],
    [stediEnv, { ...stediInput, externalPlanId: "500" }],
    [stediEnv, { ...stediInput, memberId: "TEST-ACTIVE" }],
    [env, stediInput],
  ]) {
    assert.deepEqual(
      await dispatchHealthieIntakePolicyOnce(config, request, forbidden),
      { kind: "REVIEW", reason: "INVALID_INPUT" },
    );
  }
});

test("existing published fixture with another marker is never duplicated", async () => {
  const h = harness({
    roster: [
      stediPerson,
      {
        ...stediPerson,
        id: "401",
        record_identifier: "different-operation",
      },
    ],
    person: stediPerson,
    policy: stediPolicy,
  });
  assert.deepEqual(
    await dispatchHealthieIntakePolicyOnce(stediEnv, stediInput, h.transport),
    { kind: "REVIEW", reason: "PATIENT_UNCONFIRMED" },
  );
  assert.equal(h.writes, 0);
});
