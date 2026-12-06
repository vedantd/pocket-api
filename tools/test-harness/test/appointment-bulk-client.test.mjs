import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { submitBulkVerifications } from "../../../apps/web/src/lib/verifications.ts";

const clinic = randomUUID();
const items = Array.from({ length: 2 }, () => ({
  idempotencyKey: randomUUID(),
  input: {
    appointmentId: randomUUID(),
    kind: "COVERAGE",
    priority: "NORMAL",
  },
}));
const accepted = {
  idempotencyKey: items[0].idempotencyKey,
  outcome: "ACCEPTED",
  verification: { id: randomUUID() },
};
const rejected = {
  idempotencyKey: items[1].idempotencyKey,
  outcome: "REJECTED",
  reason: "CONFLICT",
};

test("bulk client preserves request keys and independent outcomes", async () => {
  const transport = async (url, request) => {
    assert.equal(url, "/v1/organizations/" + clinic + "/verifications/bulk");
    assert.equal(request.method, "POST");
    assert.deepEqual(JSON.parse(request.body), { items });
    return Response.json({ results: [accepted, rejected] });
  };
  assert.deepEqual(await submitBulkVerifications(clinic, items, transport), [
    accepted,
    rejected,
  ]);
});

test("bulk client rejects incomplete, duplicate or unexpected response keys", async () => {
  for (const results of [
    [accepted],
    [accepted, accepted],
    [accepted, { ...rejected, idempotencyKey: randomUUID() }],
    [accepted, { ...rejected, reason: "UNKNOWN" }],
  ]) {
    await assert.rejects(
      submitBulkVerifications(clinic, items, async () =>
        Response.json({ results }),
      ),
    );
  }
  await assert.rejects(
    submitBulkVerifications(clinic, [], async () => {
      assert.fail("Empty batch must not reach transport");
    }),
  );
});
