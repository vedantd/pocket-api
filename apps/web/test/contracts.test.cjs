const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  benefitValue,
  statusLabel,
  worklistRequest,
  submitVerification,
} = require("../src/lib/verifications.ts");
const {
  utcSchedule,
  appointmentLabel,
  clinicSchedule,
  localAppointmentTime,
} = require("../src/lib/appointments.ts");

const clinic = "11111111-1111-4111-8111-111111111111";

test("sensitive search stays in POST body and metrics omit pagination", () => {
  const search = { searchBy: "MEMBER_ID", query: " TEST-ACTIVE " };
  const filters = { kind: "BENEFITS", executionState: "COMPLETED" };
  const request = worklistRequest(clinic, filters, search, "cursor");
  assert.equal(
    request.path,
    "/v1/organizations/" + clinic + "/verifications/search",
  );
  assert.equal(request.options.method, "POST");
  assert.deepEqual(request.options.body, {
    ...filters,
    after: "cursor",
    searchBy: "MEMBER_ID",
    query: "TEST-ACTIVE",
  });
  const metrics = worklistRequest(clinic, filters, search, "cursor", true);
  assert.equal(metrics.path.endsWith("/search/metrics"), true);
  assert.equal(Object.hasOwn(metrics.options.body, "after"), false);
});

test("benefits preserve missing, zero, currency, basis points and visit counts", () => {
  assert.equal(benefitValue("COPAY", null), "Unavailable");
  assert.equal(benefitValue("COPAY", 0), "$0.00");
  assert.equal(benefitValue("DEDUCTIBLE", 25000), "$250.00");
  assert.equal(benefitValue("COINSURANCE", 2000), "20.00%");
  assert.equal(benefitValue("VISIT_LIMIT", 12), "12");
});

test("coverage does not override unfinished or failed execution", () => {
  for (const [executionState, expected] of [
    ["QUEUED", "Queued"],
    ["PROCESSING", "Processing"],
    ["FAILED", "Failed"],
    ["NEEDS_REVIEW", "Needs review"],
  ]) {
    assert.equal(
      statusLabel({ executionState, coverageState: "ACTIVE" }),
      expected,
    );
  }
  assert.equal(
    statusLabel({ executionState: "COMPLETED", coverageState: "UNKNOWN" }),
    "Coverage unknown",
  );
});

test("UTC scheduling rejects impossible dates and invalid time zones", () => {
  assert.deepEqual(utcSchedule("2026-11-01T05:30", "America/New_York"), {
    scheduledAt: "2026-11-01T05:30:00.000Z",
    timeZone: "America/New_York",
  });
  assert.throws(() => utcSchedule("2026-02-30T05:30", "UTC"));
  assert.throws(() => utcSchedule("2026-11-01T05:30", "Invalid/Zone"));
  assert.equal(
    appointmentLabel({
      scheduledAt: "2026-12-05T02:00:00.000Z",
      timeZone: "America/New_York",
    }).includes("Dec 4, 2026"),
    true,
  );
});

test("verification retries preserve the exact key and request body", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({
      url,
      key: options.headers.get("Idempotency-Key"),
      body: options.body,
    });
    if (requests.length === 1) throw new Error("Connection interrupted");
    return Response.json({ id: "accepted", executionState: "QUEUED" });
  });
  const key = "22222222-2222-4222-8222-222222222222";
  const input = {
    appointmentId: "33333333-3333-4333-8333-333333333333",
    kind: "BENEFITS",
    priority: "NORMAL",
  };
  await assert.rejects(submitVerification(clinic, input, key));
  const result = await submitVerification(clinic, input, key);
  assert.equal(result.id, "accepted");
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[0].key, key);
});

test("clinic scheduling resolves local time independently of browser zone", () => {
  assert.deepEqual(clinicSchedule("2026-12-05T09:30", "America/New_York"), {
    scheduledAt: "2026-12-05T14:30:00.000Z",
    timeZone: "America/New_York",
  });
  assert.deepEqual(clinicSchedule("2026-07-05T09:30", "America/New_York"), {
    scheduledAt: "2026-07-05T13:30:00.000Z",
    timeZone: "America/New_York",
  });
  assert.equal(
    localAppointmentTime("2026-12-05T14:30:00.000Z", "America/New_York"),
    "2026-12-05T09:30",
  );
});

test("clinic scheduling rejects daylight-saving gaps and overlaps", () => {
  assert.throws(
    () => clinicSchedule("2026-03-08T02:30", "America/New_York"),
    /does not exist/,
  );
  assert.throws(
    () => clinicSchedule("2026-11-01T01:30", "America/New_York"),
    /occurs twice/,
  );
  assert.throws(() => clinicSchedule("2026-02-30T09:00", "America/New_York"));
  assert.throws(() => clinicSchedule("2026-12-05T09:00", "Invalid/Zone"));
});

test("workspace record routes preserve only validated opaque identifiers", () => {
  const {
    readWorkspaceRoute,
    workspaceUrl,
  } = require("../src/lib/workspace-route.ts");
  const recordId = "22222222-2222-4222-8222-222222222222";
  const route = { clinicId: clinic, view: "patients", recordId };
  assert.deepEqual(readWorkspaceRoute(workspaceUrl(route).slice(1)), route);
  const appointmentRoute = { ...route, view: "appointments" };
  assert.deepEqual(
    readWorkspaceRoute(workspaceUrl(appointmentRoute).slice(1)),
    appointmentRoute,
  );
  assert.deepEqual(
    readWorkspaceRoute("?clinic=" + clinic + "&view=patients&record=Jane"),
    { clinicId: clinic, view: "patients" },
  );
  assert.deepEqual(
    readWorkspaceRoute("?clinic=" + clinic + "&view=team&record=" + recordId),
    { clinicId: clinic, view: "team" },
  );
  assert.equal(
    readWorkspaceRoute("?clinic=invalid&view=patients&record=" + recordId),
    "clinics",
  );
  assert.equal(
    workspaceUrl({ ...route, recordId: "private-patient-data" }),
    "/?clinic=" + clinic + "&view=patients",
  );
  assert.equal(
    workspaceUrl({ ...route, view: "audit" }),
    "/?clinic=" + clinic + "&view=audit",
  );
});

test("integration settings routes never preserve record identifiers", () => {
  const {
    readWorkspaceRoute,
    workspaceUrl,
  } = require("../src/lib/workspace-route.ts");
  const recordId = "22222222-2222-4222-8222-222222222222";
  const route = { clinicId: clinic, view: "integrations" };
  assert.deepEqual(
    readWorkspaceRoute(workspaceUrl({ ...route, recordId }).slice(1)),
    route,
  );
  assert.deepEqual(
    readWorkspaceRoute(
      "?clinic=" + clinic + "&view=integrations&record=" + recordId,
    ),
    route,
  );
});

test("completed results for changed clinical context are labeled historical", () => {
  for (const coverageState of ["ACTIVE", "INACTIVE", "UNKNOWN"]) {
    assert.equal(
      statusLabel({
        executionState: "COMPLETED",
        coverageState,
        contextCurrent: false,
      }),
      "Historical result — recheck",
    );
  }
  assert.equal(
    statusLabel({
      executionState: "COMPLETED",
      coverageState: "ACTIVE",
      contextCurrent: true,
    }),
    "Active coverage",
  );
});
