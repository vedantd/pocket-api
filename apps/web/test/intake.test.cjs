const { test } = require("node:test");
const assert = require("node:assert/strict");
const { captureIntake, bookIntake } = require("../src/lib/intake.ts");
const {
  readWorkspaceRoute,
  workspaceUrl,
} = require("../src/lib/workspace-route.ts");

const clinic = "11111111-1111-4111-8111-111111111111";
const appointmentId = "22222222-2222-4222-8222-222222222222";
const verificationId = "33333333-3333-4333-8333-333333333333";

test("intake capture replay retains exact body and request id", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(
      url,
      "/v1/organizations/" + clinic + "/ehr/healthie/intake/capture",
    );
    assert.equal(options.credentials, "same-origin");
    requests.push(options.body);
    if (requests.length === 1) throw new Error("Interrupted");
    return Response.json({ appointmentId });
  });
  const input = {
    requestId: verificationId,
    firstName: "Avery",
    dateOfBirth: "1990-01-01",
    memberId: "TEST-ACTIVE",
    startsAt: "2027-01-01T15:00:00.000Z",
    durationMinutes: 45,
  };
  await assert.rejects(captureIntake(clinic, input));
  assert.equal(
    (await captureIntake(clinic, input)).appointmentId,
    appointmentId,
  );
  assert.deepEqual(requests, [JSON.stringify(input), JSON.stringify(input)]);
});

test("booking sends current evidence identity and explicit approval", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls++;
    assert.equal(
      url,
      "/v1/organizations/" + clinic + "/ehr/healthie/intake/book",
    );
    assert.deepEqual(JSON.parse(options.body), {
      appointmentId,
      verificationId,
      revision: 1,
      startsAt: "2027-01-01T15:00:00.000Z",
      durationMinutes: 45,
      confirmedByStaff: true,
    });
    return Response.json({ kind: "LINKED" });
  });
  const status = {
    contextCurrent: true,
    appointmentRevision: 1,
    startsAt: "2027-01-01T15:00:00.000Z",
    durationMinutes: 45,
    verification: { id: verificationId, executionState: "COMPLETED" },
  };
  assert.throws(() =>
    bookIntake(clinic, appointmentId, { ...status, contextCurrent: false }),
  );
  assert.throws(() =>
    bookIntake(clinic, appointmentId, {
      ...status,
      verification: { id: verificationId, executionState: "QUEUED" },
    }),
  );
  assert.equal(
    (await bookIntake(clinic, appointmentId, status)).kind,
    "LINKED",
  );
  assert.equal(calls, 1);
});

test("intake resume route preserves only an opaque appointment id", () => {
  const route = { clinicId: clinic, view: "intake", recordId: appointmentId };
  assert.deepEqual(readWorkspaceRoute(workspaceUrl(route).slice(1)), route);
  assert.deepEqual(
    readWorkspaceRoute(
      "?clinic=" + clinic + "&view=intake&record=patient-name",
    ),
    { clinicId: clinic, view: "intake" },
  );
});
