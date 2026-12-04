const { test } = require("node:test");
const assert = require("node:assert/strict");
const { hashPassword, verifyPassword } = require("../dist/users/password");

test("passwords are salted and verified without plaintext storage", async () => {
  const password = "synthetic-test-password";
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.ok(!first.includes(password));
  assert.ok(await verifyPassword(password, first));
  assert.equal(await verifyPassword("incorrect-password", first), false);
  assert.equal(await verifyPassword(password, "invalid"), false);
});

test("scrypt work is bounded and capacity is released", async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => hashPassword("synthetic-test-password")),
  );
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    3,
  );
  const refused = results.filter((result) => result.status === "rejected");
  assert.equal(refused.length, 1);
  assert.equal(refused[0].reason.getStatus(), 503);
  assert.ok(await hashPassword("synthetic-test-password"));
});
