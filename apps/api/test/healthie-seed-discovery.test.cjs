const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  discoverHealthieSeedGroup,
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
