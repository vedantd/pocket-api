const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readHealthieAppointmentPage,
} = require("../dist/ehr/providers/healthie/healthie.client");

const config = { apiKey: "synthetic-key" };
const input = {
  expectedOrganizationId: "100",
  syntheticPatientId: "200",
  start: "2026-12-01T00:00:00Z",
  end: "2026-12-15T00:00:00Z",
  after: null,
};
const user = { id: "50", organization_id: "100" };
const appointment = {
  id: "300",
  organization_id: "100",
  appointment_category: "Individual",
  appointment_type_id: 12,
  user_id: 200,
  date: "2026-12-08T15:00:00Z",
  updated_at: "2026-12-01T14:00:00Z",
  deleted_at: null,
  pm_status: "Cancelled",
  confirmed: true,
  client_confirmed: true,
};
const json = (data) =>
  new Response(JSON.stringify({ data }), {
    headers: { "content-type": "application/json" },
  });

function transport(nodes, info, account = user) {
  let calls = 0;
  return async () => {
    calls++;
    if (calls === 1) return json({ currentUser: account });
    return json({
      currentUser: account,
      appointments: { nodes, page_info: info },
    });
  };
}

test("Healthie page preserves source status and pagination", async () => {
  const result = await readHealthieAppointmentPage(
    config,
    input,
    transport([appointment], { has_next_page: true, end_cursor: "next" }),
  );
  assert.deepEqual(result, {
    kind: "PAGE",
    appointments: [
      {
        externalId: "300",
        externalPatientId: "200",
        externalTypeId: "12",
        scheduledAt: appointment.date,
        sourceUpdatedAt: appointment.updated_at,
        sourceStatus: "Cancelled",
        providerConfirmed: true,
        clientConfirmed: true,
      },
    ],
    nextCursor: "next",
  });
});

test("Healthie appointment request is scoped and read-only", async () => {
  let calls = 0;
  const result = await readHealthieAppointmentPage(
    config,
    input,
    async (url, init) => {
      assert.equal(url, "https://staging-api.gethealthie.com/graphql");
      assert.equal(init.redirect, "error");
      calls++;
      if (calls === 1) return json({ currentUser: user });
      const body = JSON.parse(init.body);
      assert.deepEqual(body.variables, {
        organization: "100",
        patient: "200",
        start: input.start,
        end: input.end,
        after: null,
      });
      assert.match(body.query, /with_all_statuses: true/);
      assert.match(body.query, /include_suborganizations: false/);
      assert.match(body.query, /\bdeleted_at\b/);
      return json({
        currentUser: user,
        appointments: {
          nodes: [],
          page_info: { has_next_page: false, end_cursor: null },
        },
      });
    },
  );
  assert.deepEqual(result, {
    kind: "PAGE",
    appointments: [],
    nextCursor: null,
  });
  assert.equal(calls, 2);
});

test("Healthie rejects scope mismatches before returning records", async () => {
  for (const node of [
    { ...appointment, organization_id: "other" },
    { ...appointment, user_id: 999 },
  ]) {
    assert.deepEqual(
      await readHealthieAppointmentPage(
        config,
        input,
        transport([node], { has_next_page: false }),
      ),
      { kind: "REVIEW", reason: "SCOPE_MISMATCH" },
    );
  }
  let calls = 0;
  assert.deepEqual(
    await readHealthieAppointmentPage(config, input, async () => {
      calls++;
      return json({ currentUser: { ...user, organization_id: "wrong" } });
    }),
    { kind: "REVIEW", reason: "SCOPE_MISMATCH" },
  );
  assert.equal(calls, 1);
});

test("Healthie rejects duplicates, out-of-window dates and cursor loops", async () => {
  for (const nodes of [
    [appointment, appointment],
    [{ ...appointment, date: "2026-11-01T00:00:00Z" }],
    [{ ...appointment, appointment_category: "Group" }],
  ]) {
    assert.deepEqual(
      await readHealthieAppointmentPage(
        config,
        input,
        transport(nodes, { has_next_page: false }),
      ),
      { kind: "REVIEW", reason: "INVALID_RESPONSE" },
    );
  }
  assert.deepEqual(
    await readHealthieAppointmentPage(
      config,
      { ...input, after: "next" },
      transport([appointment], { has_next_page: true, end_cursor: "next" }),
    ),
    { kind: "REVIEW", reason: "INVALID_RESPONSE" },
  );
  assert.deepEqual(
    await readHealthieAppointmentPage(
      config,
      { ...input, end: "2027-01-20T00:00:00Z" },
      async () => assert.fail("No network expected"),
    ),
    { kind: "REVIEW", reason: "INVALID_INPUT" },
  );
});

test("appointment reader rejects deleted records and impossible calendar dates", async () => {
  for (const node of [
    { ...appointment, deleted_at: "2026-12-01T12:00:00Z" },
    { ...appointment, deleted_at: undefined },
    { ...appointment, date: "2026-11-31T15:00:00Z" },
    { ...appointment, updated_at: "2026-11-31T15:00:00Z" },
    { ...appointment, date: "2026-12-08T24:00:00Z" },
  ]) {
    assert.deepEqual(
      await readHealthieAppointmentPage(
        config,
        input,
        transport([node], { has_next_page: false }),
      ),
      { kind: "REVIEW", reason: "INVALID_RESPONSE" },
    );
  }
  assert.deepEqual(
    await readHealthieAppointmentPage(
      config,
      { ...input, start: "2026-11-31T00:00:00Z" },
      async () => assert.fail("Invalid date must not reach the provider"),
    ),
    { kind: "REVIEW", reason: "INVALID_INPUT" },
  );
});
