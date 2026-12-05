const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  checkHealthieSandboxReads,
} = require("../dist/ehr/providers/healthie/healthie-read-check");

const config = { apiKey: "synthetic-key" };
const input = {
  expectedOrganizationId: "100",
  syntheticPatientId: "200",
  start: "2026-12-01T00:00:00Z",
  end: "2026-12-15T00:00:00Z",
};

const context = {
  kind: "READ",
  patient: { externalId: "200", active: true },
  policies: [{ externalId: "300" }],
};

const page = (id, nextCursor) => ({
  kind: "PAGE",
  appointments: [{ externalId: id, externalPatientId: "200" }],
  nextCursor,
});

test("sandbox read check aggregates complete bounded pages without identifiers", async () => {
  const cursors = [];
  const result = await checkHealthieSandboxReads(config, input, {
    patient: async () => context,
    appointments: async (_config, query, signal) => {
      assert.ok(signal instanceof AbortSignal);
      cursors.push(query.after);
      return query.after === null ? page("500", "next") : page("501", null);
    },
  });
  assert.deepEqual(cursors, [null, "next"]);
  assert.deepEqual(result, {
    kind: "READ_COMPLETE",
    appointments: 2,
    policies: 1,
    activePatient: true,
  });
});

test("sandbox read check propagates rejected patient scope without paging", async () => {
  assert.deepEqual(
    await checkHealthieSandboxReads(config, input, {
      patient: async () => ({ kind: "REVIEW", reason: "SCOPE_MISMATCH" }),
      appointments: async () => assert.fail("Unexpected appointment read"),
    }),
    { kind: "REVIEW", reason: "SCOPE_MISMATCH" },
  );
});

test("sandbox read check rejects duplicated appointments and cursor cycles", async () => {
  for (const mode of ["duplicate", "cursor"]) {
    let n = 0;
    const result = await checkHealthieSandboxReads(config, input, {
      patient: async () => context,
      appointments: async () => {
        n++;
        return page(
          mode === "duplicate" ? "500" : String(500 + n),
          "same-cursor",
        );
      },
    });
    assert.deepEqual(result, { kind: "REVIEW", reason: "PAGINATION_CONFLICT" });
    assert.equal(n, 2);
  }
});

test("sandbox read check stops at page budget rather than reporting partial success", async () => {
  let n = 0;
  const result = await checkHealthieSandboxReads(config, input, {
    patient: async () => context,
    appointments: async () => {
      n++;
      return page(String(500 + n), "cursor-" + n);
    },
  });
  assert.deepEqual(result, { kind: "REVIEW", reason: "PAGINATION_LIMIT" });
  assert.equal(n, 4);
});
