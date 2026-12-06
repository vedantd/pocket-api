const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readHealthieDemoRoster,
} = require("../dist/ehr/providers/healthie/healthie.client");

const config = { apiKey: "synthetic" };
const input = { expectedOrganizationId: "org", groupId: "demo" };

function user(id, overrides = {}) {
  return {
    id,
    organization_id: "org",
    is_patient: true,
    active: true,
    user_group_id: "demo",
    ...overrides,
  };
}

function page(nodes, next = null, org = "org") {
  return Response.json({
    data: {
      currentUser: { organization_id: org },
      users: {
        nodes,
        page_info: { has_next_page: next !== null, end_cursor: next },
      },
    },
  });
}

test("demo discovery returns a complete paginated roster of IDs", async () => {
  let calls = 0;
  const result = await readHealthieDemoRoster(
    config,
    input,
    async (url, req) => {
      assert.equal(url, "https://staging-api.gethealthie.com/graphql");
      assert.equal(req.redirect, "error");
      const { query, variables } = JSON.parse(req.body);
      assert.match(query, /group_id: \$group/);
      assert.match(query, /include_suborg_patients: false/);
      assert.equal(variables.group, "demo");
      calls++;
      if (calls === 1) {
        assert.equal(variables.after, null);
        return page([user("2")], "cursor1");
      }
      assert.equal(variables.after, "cursor1");
      return page([user("1")]);
    },
  );
  assert.equal(calls, 2);
  assert.deepEqual(result, { kind: "ROSTER", patientIds: ["1", "2"] });
});

test("roster rejects foreign organizations, groups and nonpatients", async () => {
  for (const response of [
    page([user("1")], null, "other"),
    page([user("1", { organization_id: "other" })]),
    page([user("1", { user_group_id: "other" })]),
    page([user("1", { is_patient: false })]),
    page([user("1", { active: false })]),
  ]) {
    assert.deepEqual(
      await readHealthieDemoRoster(config, input, async () => response),
      { kind: "REVIEW", reason: "SCOPE_MISMATCH" },
    );
  }
});

test("pagination does not silently truncate or return partially trusted IDs", async () => {
  let calls = 0;
  const result = await readHealthieDemoRoster(config, input, async () => {
    calls++;
    return page([user(String(calls))], "cursor" + calls);
  });
  assert.equal(calls, 3);
  assert.deepEqual(result, { kind: "REVIEW", reason: "ROSTER_LIMIT" });
  calls = 0;
  assert.deepEqual(
    await readHealthieDemoRoster(config, input, async () => {
      calls++;
      return page([user("1")], calls === 1 ? "cursor" : null);
    }),
    { kind: "REVIEW", reason: "INVALID_RESPONSE" },
  );
  assert.deepEqual(
    await readHealthieDemoRoster(config, input, async () => page([])),
    { kind: "ROSTER", patientIds: [] },
  );
});
