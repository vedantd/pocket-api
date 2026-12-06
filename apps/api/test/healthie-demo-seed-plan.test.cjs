const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  healthieDemoSeedPlan,
} = require("../dist/ehr/providers/healthie/healthie-demo-seed-plan");
const {
  verifyEmptyHealthieDemoGroup,
  executeHealthieDemoSeed,
} = require("../dist/ehr/providers/healthie/healthie.client");

test("seed manifest is deterministic, synthetic and non-overlapping", () => {
  const plan = healthieDemoSeedPlan("1", "2", "3", "2026-12-07", ["4", "5"]);
  assert.deepEqual(
    plan,
    healthieDemoSeedPlan("1", "2", "3", "2026-12-07", ["4", "5"]),
  );
  assert.equal(plan.length, 20);
  assert.equal(new Set(plan.map((p) => p.patient.record_identifier)).size, 20);
  const visits = plan.flatMap((p) => p.appointments);
  assert.equal(visits.length, 30);
  assert.equal(new Set(visits.map((v) => v.datetime)).size, 30);
  assert.equal(new Set(visits.map((v) => v.marker)).size, 30);
  for (const item of plan) {
    assert.equal(item.patient.skipped_email, true);
    assert.equal(item.patient.dont_send_welcome, true);
    assert.equal(Object.hasOwn(item.patient, "email"), false);
    assert.equal(Object.hasOwn(item.patient, "phone_number"), false);
    assert.equal(item.patient.last_name, "Demo");
    assert.match(item.policy.num, /^TEST-/);
  }
  assert.throws(() =>
    healthieDemoSeedPlan("1", "2", "3", "2026-02-30", ["4", "5"]),
  );
  assert.throws(() =>
    healthieDemoSeedPlan("1", "2", "3", "2026-12-07", ["4", "4"]),
  );
});

test("seed preflight rejects nonempty or nonisolated groups before any write", async () => {
  const scope = { organizationId: "1", groupId: "2", providerId: "3" };
  const group = {
    id: "2",
    name: "ClearCheck Synthetic Demo",
    user_ids: [],
    users_count: 0,
    onboarding_flow_id: null,
    recurring_forms_count: 0,
    user: { id: "3", organization_id: "1" },
  };
  const check = (override = {}, org = "1") =>
    verifyEmptyHealthieDemoGroup(
      { apiKey: "test" },
      scope,
      async (url, req) => {
        assert.equal(url, "https://staging-api.gethealthie.com/graphql");
        assert.equal(req.redirect, "error");
        const body = JSON.parse(req.body);
        assert.match(body.query, /^query ClearCheckSeedGroup/);
        assert.equal(body.variables.id, "2");
        return Response.json({
          data: {
            currentUser: { id: "3", organization_id: org },
            userGroup: { ...group, ...override },
          },
        });
      },
    );
  assert.equal(await check(), true);
  for (const override of [
    { user_ids: ["existing"] },
    { users_count: 1 },
    { name: "Another group" },
    { onboarding_flow_id: "flow" },
    { recurring_forms_count: 1 },
    { user: { id: "3", organization_id: "foreign" } },
  ]) {
    assert.equal(await check(override), false);
  }
  assert.equal(await check({}, "foreign"), false);
});

test("seed executor refuses nonattested writes and never retries an ambiguous mutation", async () => {
  const future = new Date(Date.now() + 3 * 86400000)
    .toISOString()
    .slice(0, 10);
  const env = {
    NODE_ENV: "development",
    HEALTHIE_API_KEY: "synthetic",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_DEMO_COHORT_CONFIRMED: "true",
    HEALTHIE_DEMO_SEED_EXECUTE: "true",
    HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
    HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "false",
    COVERAGE_PROVIDER: "mock",
    HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "1",
    HEALTHIE_DEMO_GROUP_ID: "2",
    HEALTHIE_DEMO_SEED_PROVIDER_ID: "3",
    HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: "4",
    HEALTHIE_DEMO_SEED_PLAN_A: "5",
    HEALTHIE_DEMO_SEED_PLAN_B: "6",
    HEALTHIE_DEMO_SEED_START_DAY: future,
  };
  for (const override of [
    { HEALTHIE_DEMO_SEED_EXECUTE: "false" },
    { HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "false" },
    { HEALTHIE_SANDBOX_CONFIRMED: "false" },
    { NODE_ENV: "production" },
    { COVERAGE_PROVIDER: "stedi-sandbox" },
  ]) {
    await assert.rejects(
      executeHealthieDemoSeed({ ...env, ...override }, async () => {
        assert.fail("Unapproved seed must not reach transport");
      }),
    );
  }
  let writes = 0;
  const currentUser = { id: "3", organization_id: "1" };
  const transport = async (url, request) => {
    assert.equal(url, "https://staging-api.gethealthie.com/graphql");
    const { query, variables } = JSON.parse(request.body);
    if (query.includes("ClearCheckSeedGroup")) {
      return Response.json({
        data: {
          currentUser,
          userGroup: {
            id: "2",
            name: "ClearCheck Synthetic Demo",
            user_ids: [],
            users_count: 0,
            onboarding_flow_id: null,
            recurring_forms_count: 0,
            user: currentUser,
          },
        },
      });
    }
    if (query.includes("ClearCheckDemoRoster")) {
      return Response.json({
        data: {
          currentUser,
          users: { nodes: [], page_info: { has_next_page: false } },
        },
      });
    }
    if (query.includes("ClearCheckConnection")) {
      return Response.json({ data: { currentUser } });
    }
    assert.match(query, /^mutation ClearCheckCreateSeedPatient/);
    writes++;
    assert.equal(variables.input.skipped_email, true);
    assert.equal(variables.input.dont_send_welcome, true);
    assert.equal(Object.hasOwn(variables.input, "email"), false);
    assert.equal(Object.hasOwn(variables.input, "phone_number"), false);
    throw new Error("Connection lost after dispatch");
  };
  await assert.rejects(executeHealthieDemoSeed(env, transport), /reconcile/);
  assert.equal(writes, 1);
});
