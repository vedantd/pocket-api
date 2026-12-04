const { test } = require("node:test");
const assert = require("node:assert/strict");
const { hasPermission } = require("../dist/organizations/membership-policy");

test("permission matrix denies unknown roles and restricts mutation and administration", () => {
  assert.equal(hasPermission("owner", "organization:manage"), true);
  assert.equal(hasPermission("administrator", "organization:manage"), false);
  assert.equal(hasPermission("administrator", "team:manage"), true);
  assert.equal(hasPermission("staff", "eligibility:submit"), true);
  assert.equal(hasPermission("staff", "team:manage"), false);
  assert.equal(hasPermission("viewer", "clinic:read"), true);
  assert.equal(hasPermission("viewer", "clinic:write"), false);
  assert.equal(hasPermission("viewer", "eligibility:submit"), false);
  assert.equal(hasPermission("__proto__", "clinic:read"), false);
  assert.equal(hasPermission("unknown", "clinic:read"), false);
});
