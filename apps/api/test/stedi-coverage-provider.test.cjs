const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  StediCoverageProvider,
} = require("../dist/worker/stedi-coverage-provider");

const ref = "ec_00000000-0000-4000-8000-000000000001";
const date = "2026-12-05";
const person = {
  firstName: "Synthetic",
  lastName: "Patient",
  dateOfBirth: "1980-01-01",
};
function request(overrides = {}) {
  return {
    verificationId: "00000000-0000-4000-8000-000000000002",
    signal: new AbortController().signal,
    snapshot: {
      kind: "COVERAGE",
      clinic: { npi: "1999999984" },
      patient: { ...person },
      policy: {
        payerId: "87726",
        memberId: "SYNTHETIC-MEMBER",
        relationship: "self",
        subscriber: { ...person },
      },
      serviceDate: date,
      ...overrides,
    },
  };
}
function response(status = "ACTIVE_COVERAGE") {
  return {
    id: ref,
    payerId: "87726",
    subscriber: {
      memberId: "SYNTHETIC-MEMBER",
      dateOfBirth: person.dateOfBirth,
      name: {
        person: { firstName: person.firstName, lastName: person.lastName },
      },
      dates: { service: { start: date } },
    },
    plans: [
      {
        benefits: {
          statuses: [{ service: { system: "STC", value: "30" }, status }],
        },
      },
    ],
  };
}

test("Stedi adapter maps a coverage request and stores only normalized evidence", async () => {
  for (const [status, coverage] of [
    ["ACTIVE_COVERAGE", "ACTIVE"],
    ["INACTIVE", "INACTIVE"],
  ]) {
    let calls = 0;
    const provider = new StediCoverageProvider(
      "synthetic.key",
      async (url, options) => {
        calls++;
        assert.equal(
          url,
          "https://healthcare.us.stedi.com/2026-06-01/eligibility-check",
        );
        assert.equal(options.method, "POST");
        assert.equal(options.redirect, "error");
        assert.equal(options.headers.Authorization, "synthetic.key");
        assert.deepEqual(JSON.parse(options.body), {
          payerId: "87726",
          provider: { npi: "1999999984" },
          subscriber: {
            memberId: "SYNTHETIC-MEMBER",
            dateOfBirth: "1980-01-01",
            name: { person: { firstName: "Synthetic", lastName: "Patient" } },
          },
          encounter: {
            services: [{ system: "STC", value: "30" }],
            dates: { service: { start: date } },
          },
        });
        return Response.json({ ...response(status), raw: "discarded" });
      },
    );
    assert.deepEqual(await provider.verify(request()), {
      kind: "EVIDENCE",
      evidence: {
        coverage,
        provider: "STEDI",
        providerReference: ref,
        effectiveDate: null,
        terminationDate: null,
      },
    });
    assert.equal(calls, 1);
  }
});

test("Stedi adapter refuses dependent and benefits requests before transport", async () => {
  let calls = 0;
  const provider = new StediCoverageProvider("synthetic.key", async () => {
    calls++;
    throw new Error("unexpected outbound call");
  });
  assert.deepEqual(await provider.verify(request({ kind: "BENEFITS" })), {
    kind: "REJECTED",
  });
  const dependent = request();
  dependent.snapshot.policy.relationship = "child";
  assert.deepEqual(await provider.verify(dependent), { kind: "REJECTED" });
  const cancelled = request();
  cancelled.signal = AbortSignal.abort();
  assert.deepEqual(await provider.verify(cancelled), { kind: "UNCERTAIN" });
  assert.equal(calls, 0);
});

test("Stedi adapter treats ambiguous responses as uncertain without retries", async () => {
  for (const factory of [
    () => new Response("private", { status: 429 }),
    () => new Response("private", { status: 500 }),
    () => new Response("private", { status: 401 }),
    () => new Response("not json"),
    () => Response.json({ ...response(), errors: [{ detail: "private" }] }),
    () => Response.json({ ...response(), payerId: "wrong" }),
    () => Response.json({ ...response(), plans: [] }),
    () => Response.json({ ...response(), raw: "x".repeat(1024 * 1024) }),
    () => {
      throw new Error("private request details");
    },
  ]) {
    let calls = 0;
    const provider = new StediCoverageProvider("synthetic.key", async () => {
      calls++;
      return factory();
    });
    assert.deepEqual(await provider.verify(request()), { kind: "UNCERTAIN" });
    assert.equal(calls, 1);
  }
});
