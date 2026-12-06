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
    "test_synthetic.key",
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
      await checkStediSandboxCoverage("test_synthetic.key", invalid, async () =>
        assert.fail("No outbound request"),
      ),
      "REJECTED",
    );
  }
});

test("transport failures never become verified eligibility", async () => {
  assert.equal(
    await checkStediSandboxCoverage(
      "test_synthetic.key",
      date,
      async () => new Response("synthetic", { status: 429 }),
    ),
    "UNCERTAIN",
  );
});

test("sandbox diagnostics are bounded and do not expose response data", async () => {
  const marker = "private-response-marker";
  for (const [response, expected] of [
    [new Response(marker, { status: 429 }), "HTTP_429"],
    [new Response(marker, { status: 503 }), "HTTP_5XX"],
    [new Response(marker), "CONTENT_TYPE_UNSUPPORTED"],
    [
      new Response(marker, {
        headers: { "content-type": "application/json" },
      }),
      "TRANSPORT_OR_PARSE_FAILURE",
    ],
    [Response.json({ id: marker }), "REFERENCE_INVALID"],
  ]) {
    const diagnostics = [];
    const result = await checkStediSandboxCoverage(
      "test_synthetic.key",
      date,
      async () => response,
      (reason) => diagnostics.push(reason),
    );
    assert.equal(result, "UNCERTAIN");
    assert.deepEqual(diagnostics, [expected]);
    assert.ok(!JSON.stringify(diagnostics).includes(marker));
  }
});

test("missing echoed service date without status remains uncertain", async () => {
  const f = STEDI_SANDBOX_FIXTURE;
  const diagnostics = [];
  const result = await checkStediSandboxCoverage(
    "test_synthetic.key",
    date,
    async () =>
      Response.json({
        id: "ec_00000000-0000-4000-8000-000000000001",
        payerId: f.payerId,
        subscriber: {
          memberId: f.memberId,
          dateOfBirth: f.dateOfBirth,
          name: { person: { firstName: f.firstName, lastName: f.lastName } },
          dates: { plan: { start: date, end: date } },
        },
      }),
    (reason) => diagnostics.push(reason),
  );
  assert.equal(result, "UNCERTAIN");
  assert.deepEqual(diagnostics, ["PLAN_CARDINALITY"]);
});

test("provider issues map only to bounded diagnostic categories", async () => {
  const f = STEDI_SANDBOX_FIXTURE;
  const secret = "private-provider-message";
  for (const [fields, expected] of [
    [{ errors: [{ code: "57" }] }, "PROVIDER_ERROR_SERVICE_DATE"],
    [{ errors: [{ code: "75" }] }, "PROVIDER_ERROR_SUBSCRIBER"],
    [{ errors: [{ code: "999" }] }, "PROVIDER_ERROR_TRANSACTION_REJECTED"],
    [{ errors: [{ code: "41" }] }, "PROVIDER_ERROR_ACCESS"],
    [{ errors: [{ code: "42" }] }, "PROVIDER_ERROR_CONNECTIVITY"],
    [{ errors: [{ code: secret }] }, "PROVIDER_ERROR_OTHER"],
    [{ errors: [{ code: "57" }, { code: "75" }] }, "PROVIDER_ERROR_MIXED"],
    [
      { warnings: [{ code: "request::270::member_id_required" }] },
      "PROVIDER_WARNING_MEMBER_ID",
    ],
    [{ warnings: [{ code: secret }] }, "PROVIDER_WARNING_OTHER"],
    [
      { errors: [{ code: "75" }], warnings: [{ code: secret }] },
      "PROVIDER_ERROR_SUBSCRIBER",
    ],
    [{ warnings: null }, "PROVIDER_ISSUE_SHAPE_INVALID"],
    [{ errors: Array(33).fill({ code: "75" }) }, "PROVIDER_ISSUE_LIMIT"],
  ]) {
    const diagnostics = [];
    const result = await checkStediSandboxCoverage(
      "test_synthetic.key",
      date,
      async () =>
        Response.json({
          id: "ec_00000000-0000-4000-8000-000000000001",
          payerId: f.payerId,
          ...fields,
          description: secret,
        }),
      (reason) => diagnostics.push(reason),
    );
    assert.equal(result, "UNCERTAIN");
    assert.deepEqual(diagnostics, [expected]);
    assert.ok(!JSON.stringify(diagnostics).includes(secret));
  }
});

test("Cigna checkpoint uses only the fixed synthetic historical date", async () => {
  let calls = 0;
  const transport = async (url, options) => {
    calls++;
    assert.equal(
      url,
      "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
    );
    const request = JSON.parse(options.body);
    assert.equal(request.payerId, "62308");
    assert.equal(request.provider.npi, "1999999984");
    assert.equal(request.subscriber.memberId, "23456789100");
    assert.equal(request.subscriber.dateOfBirth, "1991-02-02");
    assert.deepEqual(request.subscriber.name.person, {
      firstName: "James",
      lastName: "Jones",
    });
    assert.deepEqual(request.encounter, {
      services: [{ system: "STC", value: "30" }],
      dates: { service: { start: "2024-06-17" } },
    });
    return Response.json({
      id: "ec_00000000-0000-4000-8000-000000000001",
      payerId: request.payerId,
      subscriber: {
        ...request.subscriber,
        dates: {
          plan: { start: "2024-01-01", end: "2024-12-31" },
          eligibility: { start: "2023-01-01" },
        },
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
  };
  assert.equal(
    await checkStediSandboxCoverage(
      "test_synthetic.key",
      "2024-06-17",
      transport,
      undefined,
      "cigna",
    ),
    "ACTIVE",
  );
  assert.equal(
    await checkStediSandboxCoverage(
      "test_synthetic.key",
      "2026-12-10",
      transport,
      undefined,
      "cigna",
    ),
    "REJECTED",
  );
  assert.equal(calls, 1);
});
