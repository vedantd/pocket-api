const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  checkHealthieSandboxReads,
  collectHealthieSandboxBatch,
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
  policies: [{ externalId: "300", externalPatientId: "200" }],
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

test("complete internal batch retains policy and appointment source revisions", async () => {
  const revision = "2026-12-01T10:00:00Z";
  const patient = { ...context.patient };
  const policies = [{ ...context.policies[0], sourceUpdatedAt: revision }];
  const appointment = {
    externalId: "500",
    externalPatientId: "200",
    sourceUpdatedAt: revision,
  };
  const result = await collectHealthieSandboxBatch(config, input, {
    patient: async () => ({ kind: "READ", patient, policies }),
    appointments: async () => ({
      kind: "PAGE",
      appointments: [appointment],
      nextCursor: null,
    }),
  });
  assert.deepEqual(result, {
    kind: "BATCH",
    patient,
    policies,
    appointments: [appointment],
  });
});

test("internal batch exposes no partial records when a later page fails", async () => {
  const result = await collectHealthieSandboxBatch(config, input, {
    patient: async () => context,
    appointments: async (_config, query) =>
      query.after === null
        ? page("500", "next")
        : { kind: "REVIEW", reason: "RATE_LIMITED" },
  });
  assert.deepEqual(result, { kind: "REVIEW", reason: "RATE_LIMITED" });
});

test("internal batch rejects mismatched patient or policy scope before paging", async () => {
  for (const wrong of [
    { ...context, patient: { ...context.patient, externalId: "wrong" } },
    {
      ...context,
      policies: [{ externalId: "300", externalPatientId: "wrong" }],
    },
  ]) {
    const result = await collectHealthieSandboxBatch(config, input, {
      patient: async () => wrong,
      appointments: async () => assert.fail("Unexpected appointment read"),
    });
    assert.deepEqual(result, { kind: "REVIEW", reason: "SCOPE_MISMATCH" });
  }
});

test("completed reads without an active patient, policy or appointment fail acceptance", async () => {
  for (const [record, nodes] of [
    [{ ...context, patient: { ...context.patient, active: false } }, ["500"]],
    [{ ...context, policies: [] }, ["500"]],
    [context, []],
  ]) {
    assert.deepEqual(
      await checkHealthieSandboxReads(config, input, {
        patient: async () => record,
        appointments: async () => ({
          kind: "PAGE",
          appointments: nodes.map((id) => ({
            externalId: id,
            externalPatientId: "200",
          })),
          nextCursor: null,
        }),
      }),
      { kind: "REVIEW", reason: "FIXTURE_INCOMPLETE" },
    );
  }
});
