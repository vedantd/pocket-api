const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  dispatchHealthieIntakePatientOnce,
  reconcileHealthieIntakePatient,
} = require("../dist/ehr/providers/healthie/healthie.client.js");

const input = {
  operationId: "12345678-1234-4123-8123-123456789abc",
  firstName: "Avery",
  dateOfBirth: "1990-01-01",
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
};
const currentUser = { id: "300", organization_id: "100" };

function harness({ mode = "success", initial = [] } = {}) {
  const patients = [...initial];
  let writes = 0;
  const response = (data) =>
    new Response(JSON.stringify({ data }), {
      headers: { "content-type": "application/json" },
    });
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
                users_count: patients.length,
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
        assert.equal(variables.group, "200");
        return response({
          currentUser,
          users: {
            nodes: patients,
            page_info: { has_next_page: false, end_cursor: null },
          },
        });
      }
      assert.match(query, /mutation ClearCheckCreateSeedPatient/);
      writes++;
      assert.equal(variables.input.dont_send_welcome, true);
      assert.equal(variables.input.skipped_email, true);
      assert.equal(variables.input.user_group_id, "200");
      assert.equal(variables.input.dietitian_id, "300");
      if (mode === "unconfirmed") throw new Error("timeout");
      const patient = {
        ...variables.input,
        id: "400",
        organization_id: "100",
        is_patient: true,
        active: true,
      };
      patients.push(patient);
      if (mode === "lost-response") throw new Error("timeout");
      return response({ createClient: { user: patient, messages: [] } });
    },
  };
}

test("new intake writes one scoped patient and confirms it by read-back", async () => {
  const h = harness();
  assert.deepEqual(
    await dispatchHealthieIntakePatientOnce(env, input, h.transport),
    { kind: "CONFIRMED", externalPatientId: "400" },
  );
  assert.deepEqual(
    await reconcileHealthieIntakePatient(env, input, h.transport),
    { kind: "CONFIRMED", externalPatientId: "400" },
  );
  assert.equal(h.writes, 1);
});

test("lost response after remote commit reconciles without another mutation", async () => {
  const h = harness({ mode: "lost-response" });
  assert.equal(
    (await dispatchHealthieIntakePatientOnce(env, input, h.transport)).kind,
    "CONFIRMED",
  );
  assert.equal(h.writes, 1);
});

test("unconfirmed write remains in review; reconciliation never writes", async () => {
  const h = harness({ mode: "unconfirmed" });
  const expected = { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" };
  assert.deepEqual(
    await dispatchHealthieIntakePatientOnce(env, input, h.transport),
    expected,
  );
  assert.deepEqual(
    await reconcileHealthieIntakePatient(env, input, h.transport),
    expected,
  );
  assert.equal(h.writes, 1);
});

test("disabled gate and invalid operation refuse before network access", async () => {
  const forbidden = async () => assert.fail("unexpected network access");
  assert.deepEqual(
    await dispatchHealthieIntakePatientOnce(
      { ...env, HEALTHIE_INTAKE_WRITE_ENABLED: "false" },
      input,
      forbidden,
    ),
    { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" },
  );
  assert.deepEqual(
    await dispatchHealthieIntakePatientOnce(
      env,
      { ...input, operationId: "invalid" },
      forbidden,
    ),
    { kind: "REVIEW", reason: "INVALID_INPUT" },
  );
});

test("matching marker with conflicting demographics refuses to write", async () => {
  const h = harness({
    initial: [
      {
        id: "400",
        organization_id: "100",
        user_group_id: "200",
        is_patient: true,
        active: true,
        record_identifier: "CC-INTAKE-" + input.operationId,
        first_name: "Other",
      },
    ],
  });
  assert.deepEqual(
    await dispatchHealthieIntakePatientOnce(env, input, h.transport),
    { kind: "REVIEW", reason: "IDENTITY_CONFLICT" },
  );
  assert.equal(h.writes, 0);
});
