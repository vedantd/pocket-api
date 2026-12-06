const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  discoverHealthieSeedGroup,
  ensureHealthieDemoGroup,
} = require("../dist/ehr/providers/healthie/healthie.client");

test("seed discovery is bounded and checks exact owner and group identity", async () => {
  const currentUser = { id: "provider", organization_id: "org" };
  const group = {
    id: "group",
    name: "ClearCheck Synthetic Demo",
    users_count: 0,
    onboarding_flow_id: null,
    recurring_forms_count: 0,
    user: currentUser,
  };
  const check = (nodes, has_next_page = false) =>
    discoverHealthieSeedGroup({ apiKey: "test" }, "org", async (url, req) => {
      assert.equal(url, "https://staging-api.gethealthie.com/graphql");
      assert.match(
        JSON.parse(req.body).query,
        /^query ClearCheckSeedGroupDiscovery/,
      );
      return Response.json({
        data: {
          currentUser,
          userGroups: { nodes, page_info: { has_next_page } },
        },
      });
    });
  assert.deepEqual(await check([]), { kind: "GROUP_MISSING" });
  assert.deepEqual(await check([group]), {
    kind: "GROUP_FOUND",
    groupId: "group",
    providerId: "provider",
    empty: true,
    onboardingDisabled: true,
    recurringFormsDisabled: true,
  });
  assert.equal((await check([group], true)).kind, "REVIEW");
  assert.equal((await check([group, group])).kind, "REVIEW");
  assert.equal(
    (await check([{ ...group, user: { ...currentUser, id: "other" } }])).kind,
    "REVIEW",
  );
});

test("group creation uses fixed staging scope and never duplicates an existing group", async () => {
  const env = {
    NODE_ENV: "development",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "451652",
    HEALTHIE_DEMO_CREATE_GROUP: "true",
    HEALTHIE_API_KEY: "synthetic",
  };
  const currentUser = { id: "provider", organization_id: "451652" };
  const group = {
    id: "group",
    name: "ClearCheck Synthetic Demo",
    users_count: 0,
    onboarding_flow_id: null,
    recurring_forms_count: 0,
    user: currentUser,
  };
  let created = false;
  let mutations = 0;
  let loseResponse = false;
  const transport = async (url, request) => {
    assert.equal(url, "https://staging-api.gethealthie.com/graphql");
    const { query, variables } = JSON.parse(request.body);
    if (query.includes("ClearCheckSeedGroupDiscovery")) {
      return Response.json({
        data: {
          currentUser,
          userGroups: {
            nodes: created ? [group] : [],
            page_info: { has_next_page: false },
          },
        },
      });
    }
    if (query.includes("ClearCheckConnection")) {
      return Response.json({ data: { currentUser } });
    }
    assert.match(query, /^mutation ClearCheckCreateDemoGroup/);
    assert.deepEqual(variables, { name: group.name });
    assert.equal(created, false);
    mutations++;
    created = true;
    if (loseResponse) throw new Error("Response lost after commit");
    return Response.json({
      data: { createGroup: { user_group: group, messages: null } },
    });
  };
  for (const invalid of [
    { NODE_ENV: "production" },
    { HEALTHIE_DEMO_CREATE_GROUP: "false" },
    { HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "other" },
  ]) {
    await assert.rejects(
      ensureHealthieDemoGroup({ ...env, ...invalid }, async () => {
        assert.fail("No network request permitted");
      }),
    );
  }
  assert.deepEqual(await ensureHealthieDemoGroup(env, transport), {
    kind: "CREATED",
    empty: true,
  });
  assert.deepEqual(await ensureHealthieDemoGroup(env, transport), {
    kind: "EXISTS",
    empty: true,
  });
  assert.equal(mutations, 1);
  // Independent synthetic test scenario: a committed write loses its reply.
  created = false;
  loseResponse = true;
  assert.deepEqual(await ensureHealthieDemoGroup(env, transport), {
    kind: "RECONCILED",
    empty: true,
  });
  assert.equal(mutations, 2);
});
