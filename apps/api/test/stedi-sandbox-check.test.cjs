const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  checkStediSandboxCoverage,
} = require("../dist/worker/stedi-sandbox-check");
const {
  STEDI_SANDBOX_FIXTURE,
} = require("../dist/worker/stedi-sandbox-coverage-provider");

const date = "2026-12-05";

test("live checkpoint uses the actual adapter and a fixed synthetic identity", async () => {
  const f = STEDI_SANDBOX_FIXTURE;
  let calls = 0;
  const result = await checkStediSandboxCoverage(
    "synthetic.key",
    date,
    async (url, options) => {
      calls++;
      assert.equal(
        url,
        "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
      );
      assert.deepEqual(JSON.parse(options.body), {
        payerId: f.payerId,
        provider: { npi: f.npi },
        subscriber: {
          memberId: f.memberId,
          dateOfBirth: f.dateOfBirth,
          name: { person: { firstName: f.firstName, lastName: f.lastName } },
        },
        encounter: {
          services: [{ system: "STC", value: "30" }],
          dates: { service: { start: date } },
        },
      });
      return Response.json({
        id: "ec_00000000-0000-4000-8000-000000000001",
        payerId: f.payerId,
        subscriber: {
          memberId: f.memberId,
          dateOfBirth: f.dateOfBirth,
          name: { person: { firstName: f.firstName, lastName: f.lastName } },
          dates: { service: { start: date } },
        },
        plans: [
          {
            benefits: {
              statuses: [
                {
                  status: "ACTIVE_COVERAGE",
                  service: { system: "STC", value: "30" },
                },
              ],
            },
          },
        ],
      });
    },
  );
  assert.equal(result, "ACTIVE");
  assert.equal(calls, 1);
});

test("invalid dates cannot dispatch a sandbox request", async () => {
  for (const invalid of ["2026-02-30", "invalid"]) {
    assert.equal(
      await checkStediSandboxCoverage("synthetic.key", invalid, async () =>
        assert.fail("No outbound request"),
      ),
      "REJECTED",
    );
  }
});

test("transport failures never become verified eligibility", async () => {
  assert.equal(
    await checkStediSandboxCoverage(
      "synthetic.key",
      date,
      async () => new Response("synthetic", { status: 429 }),
    ),
    "UNCERTAIN",
  );
});
