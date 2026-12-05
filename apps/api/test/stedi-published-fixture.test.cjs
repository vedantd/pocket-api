const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  checkStediPublishedFixture,
} = require("../dist/worker/stedi-published-fixture");

const request = {
  payerId: "60054",
  provider: { npi: "1999999984" },
  subscriber: {
    name: { person: { firstName: "Jane", lastName: "Doe" } },
    memberId: "AETNA12345",
    dateOfBirth: "2004-04-04",
  },
  encounter: { services: [{ value: "30", system: "STC" }] },
};
const response = {
  id: "ec_00000000-0000-4000-8000-000000000001",
  payerId: request.payerId,
  subscriber: request.subscriber,
  plans: [{}],
};

test("published fixture matches the official SDK payload without adding dates", async () => {
  let calls = 0;
  const result = await checkStediPublishedFixture(
    "test_synthetic",
    async (url, init) => {
      calls++;
      assert.equal(
        url,
        "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
      );
      assert.equal(init.redirect, "error");
      assert.deepEqual(JSON.parse(init.body), request);
      return Response.json(response);
    },
  );
  assert.equal(result, "FIXTURE_ACCEPTED");
  assert.equal(calls, 1);
});

test("fixture acceptance rejects production and unknown keys before transport", async () => {
  for (const key of ["prod_synthetic", "synthetic", "test_"]) {
    assert.equal(
      await checkStediPublishedFixture(key, async () =>
        assert.fail("Unexpected transport"),
      ),
      "TEST_KEY_REQUIRED",
    );
  }
});

test("fixture acceptance rejects errors, wrong identity and malformed responses", async () => {
  for (const [body, expected] of [
    [{ ...response, errors: [{ code: "75" }] }, "PROVIDER_ISSUES"],
    [{ ...response, warnings: null }, "PROVIDER_ISSUES"],
    [{ ...response, payerId: "wrong" }, "RESPONSE_MISMATCH"],
    [{ ...response, subscriber: {} }, "RESPONSE_MISMATCH"],
    [{ ...response, plans: [] }, "RESPONSE_MISMATCH"],
    [[], "UNCERTAIN"],
  ]) {
    assert.equal(
      await checkStediPublishedFixture("test_synthetic", async () =>
        Response.json(body),
      ),
      expected,
    );
  }
});
