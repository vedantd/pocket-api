const { test } = require("node:test");
const assert = require("node:assert/strict");
const { canManageMember } = require("../dist/organizations/team-policy");

test("administrators may manage only staff and viewers; staff cannot escalate", () => {
  assert.equal(canManageMember("owner", "staff", "owner"), true);
  assert.equal(canManageMember("administrator", "staff", "viewer"), true);
  assert.equal(canManageMember("administrator", "staff", null), true);
  assert.equal(
    canManageMember("administrator", "staff", "administrator"),
    false,
  );
  assert.equal(canManageMember("administrator", "viewer", "owner"), false);
  assert.equal(canManageMember("administrator", "owner", null), false);
  assert.equal(canManageMember("staff", "viewer", "staff"), false);
  assert.equal(canManageMember("viewer", "viewer", null), false);
});
