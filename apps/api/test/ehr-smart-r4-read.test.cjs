const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readSmartR4Visit } = require("../dist/ehr/smart-r4-read");

const ids = {
  patient: "fixture-patient",
  coverage: "fixture-coverage",
  appointment: "fixture-appointment",
};

function resource(url) {
  const [, type, id] = new URL(url).pathname.split("/");
  return new Response(JSON.stringify({ resourceType: type, id }), {
    headers: { "content-type": "application/fhir+json; charset=utf-8" },
  });
}

test("SMART sandbox reads only exact fixture resource paths without credentials", async () => {
  const requests = [];
  const result = await readSmartR4Visit(ids, true, async (url, init) => {
    requests.push(url);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers.Authorization, undefined);
    assert.ok(init.signal instanceof AbortSignal);
    return resource(url);
  });
  assert.equal(result.kind, "READ");
  assert.deepEqual(requests, [
    "https://r4.smarthealthit.org/Patient/fixture-patient",
    "https://r4.smarthealthit.org/Coverage/fixture-coverage",
    "https://r4.smarthealthit.org/Appointment/fixture-appointment",
  ]);
});

test("SMART sandbox rejects unconfirmed or unsafe fixture identifiers", async () => {
  const transport = async () => {
    assert.fail("Unexpected network request");
  };
  assert.deepEqual(await readSmartR4Visit(ids, false, transport), {
    kind: "REVIEW",
    reason: "SANDBOX_NOT_CONFIRMED",
  });
  for (const patient of [
    "..",
    ".",
    "../Patient/other",
    "https://example.invalid",
    "x?query=y",
    "a%2Fb",
  ]) {
    assert.deepEqual(
      await readSmartR4Visit({ ...ids, patient }, true, transport),
      { kind: "REVIEW", reason: "INVALID_FIXTURE_ID" },
    );
  }
});

test("SMART sandbox never treats unexpected responses as importable", async () => {
  const json = (body) =>
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    });
  const cases = [
    ["HTTP_REJECTED", () => new Response(null, { status: 302 })],
    ["HTTP_REJECTED", () => new Response(null, { status: 429 })],
    ["INVALID_RESPONSE", () => new Response("<html>")],
    ["INVALID_RESPONSE", () => json({ resourceType: "OperationOutcome" })],
    [
      "INVALID_RESPONSE",
      () => json({ resourceType: "Patient", id: "wrong-id" }),
    ],
    ["RESPONSE_TOO_LARGE", () => json({ text: "x".repeat(300000) })],
  ];
  for (const [reason, reply] of cases) {
    let requests = 0;
    const result = await readSmartR4Visit(ids, true, async () => {
      requests++;
      return reply();
    });
    assert.deepEqual(result, { kind: "REVIEW", reason });
    assert.equal(requests, 1);
  }
});

test("SMART sandbox suppresses raw transport failure messages", async () => {
  const result = await readSmartR4Visit(ids, true, async () => {
    throw new Error("sensitive example transport failure");
  });
  assert.deepEqual(result, {
    kind: "REVIEW",
    reason: "TRANSPORT_FAILURE",
  });
});
