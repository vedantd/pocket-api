const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  canonicalSourceRevision,
  classifySourceRevision,
} = require("../dist/ehr/domain/source-revision");

test("source revision canonicalization preserves fractional precision and offset equivalence", () => {
  assert.equal(
    canonicalSourceRevision("2026-12-01T07:00:00.123456789-05:00"),
    "2026-12-01T12:00:00.123456789Z",
  );
  assert.equal(
    canonicalSourceRevision("2026-12-01T12:00:00Z"),
    "2026-12-01T12:00:00.000000000Z",
  );
  for (const invalid of [
    null,
    "2026-02-30T12:00:00Z",
    "2026-12-01T24:00:00Z",
    "2026-12-01T12:00:60Z",
    "2026-12-01T12:00:00-00:00",
    "2026-12-01T12:00:00+25:00",
    "2026-12-01T12:00:00.1234567890Z",
  ]) {
    assert.equal(canonicalSourceRevision(invalid), null);
  }
});

test("revision classification cannot turn stale or conflicting evidence into a replay", () => {
  const prior = "2026-12-01T12:00:00.123456789Z";
  const same = "2026-12-01T07:00:00.123456789-05:00";
  const older = "2026-12-01T12:00:00.123456788Z";
  const newer = "2026-12-01T12:00:00.123456790Z";
  assert.equal(classifySourceRevision(null, prior, false), "FIRST");
  assert.equal(classifySourceRevision(prior, same, true), "REPLAY");
  assert.equal(classifySourceRevision(prior, same, false), "REVISION_CONFLICT");
  assert.equal(classifySourceRevision(prior, older, true), "STALE");
  assert.equal(classifySourceRevision(prior, older, false), "STALE");
  assert.equal(classifySourceRevision(prior, newer, true), "ADVANCE_UNCHANGED");
  assert.equal(
    classifySourceRevision(prior, newer, false),
    "CHANGED_REQUIRES_REVIEW",
  );
  assert.equal(
    classifySourceRevision(prior, "invalid", true),
    "INVALID_REVISION",
  );
  assert.equal(
    classifySourceRevision("invalid", newer, true),
    "INVALID_REVISION",
  );
});
