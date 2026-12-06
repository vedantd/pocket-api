const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  getSyncConfiguration,
  getSyncReadiness,
  parseSyncResult,
  runHealthieSync,
} = require("../src/lib/healthie-sync.ts");

const clinic = "11111111-1111-4111-8111-111111111111";
const summary = {
  kind: "COMPLETE",
  total: 4,
  imported: 3,
  created: 2,
  review: 1,
};

test("sync readiness and dispatch use an empty same-origin request", async () => {
  assert.equal(
    await getSyncReadiness(clinic, undefined, async () =>
      Response.json({ kind: "READY" }),
    ),
    "READY",
  );
  assert.equal(
    await getSyncReadiness(
      clinic,
      undefined,
      async () => new Response(null, { status: 404 }),
    ),
    "DISABLED",
  );
  assert.deepEqual(
    await runHealthieSync(clinic, undefined, async (url, options) => {
      assert.equal(url, "/v1/organizations/" + clinic + "/ehr/healthie/sync");
      assert.equal(options.method, "POST");
      assert.equal(options.credentials, "same-origin");
      assert.deepEqual(JSON.parse(options.body), {});
      return Response.json({ ...summary, unexpected: "discarded" });
    }),
    summary,
  );
});

test("partial sync results never imply unconfirmed imports", () => {
  const interrupted = { ...summary, kind: "INTERRUPTED", total: 6 };
  assert.deepEqual(parseSyncResult(interrupted), interrupted);
  for (const invalid of [
    { ...summary, total: 5 },
    { ...summary, created: 4 },
    { ...summary, review: -1 },
    { ...summary, imported: "3" },
    { ...summary, total: 101 },
    { kind: "unexpected" },
  ]) {
    assert.throws(() => parseSyncResult(invalid));
  }
  assert.deepEqual(parseSyncResult({ kind: "REVIEW", reason: "private" }), {
    kind: "REVIEW",
  });
});

test("only an explicit ready configuration enables the Stedi mapping option", async () => {
  for (const [raw, expected] of [
    [{ kind: "READY" }, false],
    [{ kind: "READY", stediSandboxEnabled: false }, false],
    [{ kind: "READY", stediSandboxEnabled: true }, true],
    [{ kind: "UNAVAILABLE", stediSandboxEnabled: true }, false],
  ]) {
    assert.deepEqual(
      await getSyncConfiguration(clinic, undefined, async () =>
        Response.json(raw),
      ),
      { kind: raw.kind, stediSandboxEnabled: expected },
    );
  }
  await assert.rejects(
    getSyncConfiguration(clinic, undefined, async () =>
      Response.json({ kind: "READY", stediSandboxEnabled: "true" }),
    ),
  );
});

test("sync review feedback accepts only known reasons and consistent counts", () => {
  const reviewReasons = [{ reason: "CLINICAL_CONFLICT", count: 1 }];
  assert.deepEqual(parseSyncResult({ ...summary, reviewReasons }), {
    ...summary,
    reviewReasons,
  });
  assert.deepEqual(parseSyncResult({ kind: "REVIEW", reason: "SYNC_BUSY" }), {
    kind: "REVIEW",
    reason: "SYNC_BUSY",
  });
  for (const reasons of [
    [{ reason: "private payload", count: 1 }],
    [{ reason: "CLINICAL_CONFLICT", count: 2 }],
    [{ reason: "CLINICAL_CONFLICT", count: 0 }],
    [...reviewReasons, ...reviewReasons],
  ]) {
    assert.throws(() =>
      parseSyncResult({ ...summary, reviewReasons: reasons }),
    );
  }
});
