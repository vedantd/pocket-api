const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { processNextCoverage } = require("../dist/worker/process-next-coverage");
const {
  MockCoverageProvider,
} = require("../dist/worker/mock-coverage-provider");
const { assertRestrictedWorkerRole } = require("../dist/worker/runtime-role");
const { createApplication } = require("../dist/application");
const { readEnvironment } = require("../dist/config/environment");
const { registerAccount } = require("./helpers/register.cjs");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("restricted verification submissions are idempotent, isolated and atomic", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "verify_http_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  let app;
  let worker;
  let workerRole;
  t.after(async () => {
    try {
      if (app) await app.close();
      if (worker) await worker.onApplicationShutdown();
      if (workerRole) await admin.query(`DROP ROLE "${workerRole}"`);
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  await admin.query("DELETE FROM app.auth_rate_limits");
  app = await createApplication(
    readEnvironment({ DATABASE_URL: runtime.toString(), NODE_ENV: "test" }),
  );
  await app.listen(0, "127.0.0.1");
  const base = "http://127.0.0.1:" + app.getHttpServer().address().port + "/v1";
  const request = (method, path, cookie, body, key) =>
    fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
        ...(key ? { "idempotency-key": key } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  async function account() {
    const credentials = {
      email: randomUUID() + "@example.invalid",
      password: "synthetic-test-password",
    };
    await registerAccount(
      app,
      (path, body) => request("POST", "/auth/" + path, null, body),
      credentials,
    );
    const login = await request("POST", "/auth/login", null, credentials);
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const me = await (await request("GET", "/auth/me", cookie)).json();
    return { cookie, id: me.userId };
  }
  const owner = await account();
  const viewer = await account();
  async function clinic() {
    const response = await request("POST", "/organizations", owner.cookie, {
      name: "Synthetic patient clinic",
      npi: "1234567893",
    });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  }
  const a = await clinic();
  const b = await clinic();
  const path = (id) => "/organizations/" + id + "/patients";
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$2,'viewer')",
    [a, viewer.id],
  );
  async function patientAndPolicy(org) {
    const patient = await request("POST", path(org), owner.cookie, {
      firstName: "Synthetic",
      lastName: "Patient",
      dateOfBirth: "1992-02-29",
    });
    assert.equal(patient.status, 201);
    const patientId = (await patient.json()).id;
    const policy = await request(
      "POST",
      path(org) + "/" + patientId + "/policies",
      owner.cookie,
      {
        payerId: "MOCK",
        payerName: "Mock payer",
        memberId: "TEST-ACTIVE",
        relationship: "self",
        priority: 1,
      },
    );
    assert.equal(policy.status, 201);
    return { patientId, policyId: (await policy.json()).id };
  }
  const patient = await patientAndPolicy(a);
  const other = await patientAndPolicy(a);
  const foreign = await patientAndPolicy(b);
  const visits = (org) => "/organizations/" + org + "/appointments";
  const input = {
    ...patient,
    scheduledAt: "2026-12-05T01:30:00Z",
    timeZone: "America/New_York",
    serviceType: "PT",
  };
  const created = await request("POST", visits(a), owner.cookie, input);
  assert.equal(created.status, 201);
  const appointment = await created.json();
  const endpoint = (org) => "/organizations/" + org + "/verifications";
  const body = {
    kind: "BENEFITS",
    priority: "NORMAL",
    appointmentId: appointment.id,
  };
  const submit = (key, payload = body, org = a, cookie = owner.cookie) =>
    request("POST", endpoint(org), cookie, payload, key);
  assert.equal((await submit(undefined)).status, 400);
  assert.equal(
    (await submit(randomUUID(), body, a, viewer.cookie)).status,
    403,
  );
  assert.equal((await submit(randomUUID(), body, b)).status, 404);
  assert.equal(
    (await submit(randomUUID(), { ...body, patientId: other.patientId }))
      .status,
    400,
  );
  const key = randomUUID();
  const race = await Promise.all([submit(key), submit(key)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [202, 202]);
  const first = await race[0].json();
  assert.deepEqual(await race[1].json(), first);
  assert.equal(first.executionState, "QUEUED");
  assert.equal(first.coverageState, "UNKNOWN");
  assert.equal((await submit(randomUUID())).status, 409);
  assert.equal(
    (await submit(key, { ...body, priority: "SAME_DAY" })).status,
    409,
  );
  const stored = await admin.query(
    `SELECT v.patient_revision,v.appointment_revision,i.snapshot
     FROM app.verifications v JOIN app.verification_inputs i
       ON i.organization_id = v.organization_id AND i.verification_id = v.id
     WHERE v.organization_id = $1 AND v.id = $2`,
    [a, first.id],
  );
  assert.equal(stored.rowCount, 1);
  assert.equal(stored.rows[0].snapshot.policy.memberId, "TEST-ACTIVE");
  assert.equal(
    stored.rows[0].snapshot.policy.subscriber.firstName,
    "Synthetic",
  );
  assert.equal(stored.rows[0].snapshot.serviceDate, "2026-12-04");
  assert.equal(stored.rows[0].patient_revision, 1);
  assert.equal(stored.rows[0].appointment_revision, 1);
  assert.ok(!JSON.stringify(first).includes("TEST-ACTIVE"));
  const changed = await request(
    "POST",
    path(a) + "/" + patient.patientId + "/correct",
    owner.cookie,
    {
      firstName: "Corrected",
      lastName: "Patient",
      dateOfBirth: "1992-02-29",
      revision: 1,
    },
  );
  assert.equal(changed.status, 200);
  assert.deepEqual(await (await submit(key)).json(), first);
  const unchanged = await admin.query(
    "SELECT snapshot FROM app.verification_inputs WHERE organization_id = $1 AND verification_id = $2",
    [a, first.id],
  );
  assert.deepEqual(unchanged.rows[0].snapshot, stored.rows[0].snapshot);

  const adHoc = {
    kind: "COVERAGE",
    priority: "SAME_DAY",
    patientId: patient.patientId,
    policyId: patient.policyId,
    serviceDate: "2026-12-05",
  };
  const secondKey = randomUUID();
  // Force the final audit write to fail. No metadata or snapshot may survive.
  await admin.query(
    "REVOKE INSERT (organization_id,actor_id,action,resource_id) ON app.audit_events FROM clearcheck_api",
  );
  try {
    assert.equal((await submit(secondKey, adHoc)).status, 500);
  } finally {
    await admin.query(
      "GRANT INSERT (organization_id,actor_id,action,resource_id) ON app.audit_events TO clearcheck_api",
    );
  }
  const rolledBack = await admin.query(
    "SELECT id FROM app.verifications WHERE organization_id = $1 AND idempotency_key = $2",
    [a, secondKey],
  );
  assert.equal(rolledBack.rowCount, 0);
  const second = await submit(secondKey, adHoc);
  assert.equal(second.status, 202);
  const coverageCheck = await second.json();
  const detailPath = endpoint(a) + "/" + coverageCheck.id;
  const pendingDetail = await request("GET", detailPath, viewer.cookie);
  assert.equal(pendingDetail.status, 200);
  const pending = await pendingDetail.json();
  assert.equal(pending.executionState, "QUEUED");
  assert.equal(pending.evidence, null);
  assert.equal(pending.benefits, null);
  const counts = await admin.query(
    `SELECT
       (SELECT count(*)::int FROM app.verifications WHERE organization_id = $1) AS checks,
       (SELECT count(*)::int FROM app.verification_inputs WHERE organization_id = $1) AS inputs,
       (SELECT count(*)::int FROM app.audit_events WHERE organization_id = $1 AND action = 'VERIFICATION_QUEUED') AS events`,
    [a],
  );
  assert.deepEqual(counts.rows[0], { checks: 2, inputs: 2, events: 2 });
  const foreignBody = {
    ...adHoc,
    patientId: foreign.patientId,
    policyId: foreign.policyId,
  };
  assert.equal((await submit(randomUUID(), foreignBody)).status, 404);

  // The worker consumes the real HTTP-created immutable snapshot using a
  // separate restricted login. The earlier benefits job must remain queued.
  workerRole = "verify_worker_" + randomUUID().replaceAll("-", "");
  const workerPassword = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${workerRole}" LOGIN PASSWORD '${workerPassword}' IN ROLE clearcheck_worker`,
  );
  const workerUrl = new URL(url);
  workerUrl.username = workerRole;
  workerUrl.password = workerPassword;
  worker = new Database(workerUrl.toString());
  await assertRestrictedWorkerRole(worker);
  assert.equal(
    await processNextCoverage(worker, new MockCoverageProvider()),
    "COMPLETED",
  );

  const completed = await submit(secondKey, adHoc);
  assert.equal(completed.status, 202);
  const replay = await completed.json();
  assert.equal(replay.id, coverageCheck.id);
  assert.equal(replay.executionState, "COMPLETED");
  assert.equal(replay.coverageState, "ACTIVE");
  assert.ok(!JSON.stringify(replay).includes("TEST-ACTIVE"));
  assert.deepEqual(await (await submit(key)).json(), first);

  const detail = await request("GET", detailPath, viewer.cookie);
  assert.equal(detail.status, 200);
  const result = await detail.json();
  assert.equal(result.id, coverageCheck.id);
  assert.equal(result.executionState, "COMPLETED");
  assert.equal(result.coverageState, "ACTIVE");
  assert.equal(result.patientId, patient.patientId);
  assert.equal(result.patientRevision, 2);
  assert.equal(result.contextCurrent, true);
  assert.equal(result.serviceDate, "2026-12-05");
  assert.equal(result.failureCode, null);
  assert.equal(result.evidence.provider, "MOCK");
  assert.equal(result.evidence.schemaVersion, 1);
  assert.equal(result.evidence.effectiveDate, null);
  assert.equal(result.evidence.terminationDate, null);
  assert.ok(result.finishedAt);
  assert.ok(result.evidence.recordedAt);
  assert.equal(Object.hasOwn(result.evidence, "providerReference"), false);
  assert.equal(Object.hasOwn(result, "snapshot"), false);
  assert.equal(JSON.stringify(result).includes("TEST-ACTIVE"), false);
  assert.equal(
    (await request("GET", endpoint(b) + "/" + coverageCheck.id, owner.cookie))
      .status,
    404,
  );
  assert.equal((await request("GET", detailPath, null)).status, 401);
  assert.equal(
    (await request("GET", endpoint(a) + "/invalid", owner.cookie)).status,
    400,
  );
  const benefitsDetail = await request(
    "GET",
    endpoint(a) + "/" + first.id,
    owner.cookie,
  );
  const benefitsResult = await benefitsDetail.json();
  assert.equal(benefitsDetail.status, 200);
  assert.equal(benefitsResult.executionState, "QUEUED");
  assert.equal(benefitsResult.evidence, null);
  assert.equal(benefitsResult.benefits, null);
  assert.equal(result.benefits, null);

  const list = async (suffix = "", org = a, cookie = viewer.cookie) => {
    const response = await request("GET", endpoint(org) + suffix, cookie);
    assert.equal(response.status, 200);
    return response.json();
  };
  const worklist = await list();
  assert.equal(worklist.nextCursor, null);
  assert.deepEqual(
    worklist.verifications.map((item) => item.id),
    [coverageCheck.id, first.id],
  );
  assert.equal(worklist.verifications[0].maskedMemberId, "****TIVE");
  assert.equal(worklist.verifications[1].patientRevision, 1);
  assert.equal(worklist.verifications[1].currentPatientRevision, 2);
  assert.equal(worklist.verifications[0].contextCurrent, true);
  assert.equal(worklist.verifications[1].contextCurrent, false);
  assert.equal(JSON.stringify(worklist).includes("TEST-ACTIVE"), false);
  assert.deepEqual(
    (
      await list("?executionState=COMPLETED&coverageState=ACTIVE")
    ).verifications.map((item) => item.id),
    [coverageCheck.id],
  );
  assert.deepEqual(
    (await list("?after=" + coverageCheck.id)).verifications.map(
      (item) => item.id,
    ),
    [first.id],
  );
  assert.deepEqual((await list("", b, owner.cookie)).verifications, []);
  assert.deepEqual(
    (await list("?after=" + coverageCheck.id, b, owner.cookie)).verifications,
    [],
  );
  for (const [searchBy, query, expected] of [
    ["PATIENT_NAME", "Corrected Patient", [coverageCheck.id, first.id]],
    ["MEMBER_ID", "TEST-ACTIVE", [coverageCheck.id, first.id]],
    ["MEMBER_ID", "ACTIVE", []],
    ["CHECK_ID", first.id, [first.id]],
    ["PATIENT_NAME", "%", []],
  ]) {
    const search = await request(
      "POST",
      endpoint(a) + "/search",
      viewer.cookie,
      { searchBy, query: query === "%" ? "%%" : query },
    );
    assert.equal(search.status, 200);
    assert.deepEqual(
      (await search.json()).verifications.map((item) => item.id),
      expected,
    );
  }
  for (const suffix of [
    "?executionState=INVALID",
    "?from=2026-12-05&through=2026-12-04",
    "?after=invalid",
    "?memberId=TEST-ACTIVE",
  ]) {
    assert.equal(
      (await request("GET", endpoint(a) + suffix, owner.cookie)).status,
      400,
    );
  }

  const metrics = async (suffix = "", org = a) => {
    const response = await request(
      "GET",
      endpoint(org) + "/metrics" + suffix,
      owner.cookie,
    );
    assert.equal(response.status, 200);
    return response.json();
  };
  const totals = await metrics();
  assert.deepEqual(totals, {
    total: 2,
    primary: 2,
    rechecks: 0,
    primaryCompleted: 1,
    rechecksCompleted: 0,
    execution: {
      queued: 1,
      processing: 0,
      completed: 1,
      failed: 0,
      needsReview: 0,
    },
    completedCoverage: { active: 1, inactive: 0, unknown: 0 },
  });
  assert.equal((await metrics("?kind=BENEFITS")).total, 1);
  assert.equal((await metrics("?kind=BENEFITS")).completedCoverage.unknown, 0);
  assert.equal((await metrics("?executionState=COMPLETED")).total, 1);
  assert.equal((await metrics("", b)).total, 0);
  const searchedMetrics = await request(
    "POST",
    endpoint(a) + "/search/metrics",
    viewer.cookie,
    { searchBy: "MEMBER_ID", query: "TEST-ACTIVE" },
  );
  assert.equal(searchedMetrics.status, 200);
  assert.deepEqual(await searchedMetrics.json(), totals);
  assert.equal(
    (
      await request(
        "GET",
        endpoint(a) + "/metrics?after=" + coverageCheck.id,
        owner.cookie,
      )
    ).status,
    400,
  );

  const evidence = await admin.query(
    `SELECT provider,provider_reference FROM app.verification_coverage_evidence
     WHERE organization_id = $1 AND verification_id = $2`,
    [a, coverageCheck.id],
  );
  assert.deepEqual(evidence.rows, [
    { provider: "MOCK", provider_reference: coverageCheck.id },
  ]);
  const audit = await admin.query(
    `SELECT action,actor_kind FROM app.audit_events
     WHERE organization_id = $1 AND resource_id = $2 ORDER BY occurred_at,id`,
    [a, coverageCheck.id],
  );
  assert.deepEqual(audit.rows, [
    { action: "VERIFICATION_QUEUED", actor_kind: "USER" },
    { action: "VERIFICATION_CLAIMED", actor_kind: "SYSTEM" },
    { action: "VERIFICATION_DISPATCH_STARTED", actor_kind: "SYSTEM" },
    { action: "VERIFICATION_COMPLETED", actor_kind: "SYSTEM" },
  ]);

  // New submission with terminal parent must capture the current context.
  const corrected = await request(
    "POST",
    path(a) + "/" + patient.patientId + "/correct",
    owner.cookie,
    {
      firstName: "Rechecked",
      lastName: "Patient",
      dateOfBirth: "1992-02-29",
      revision: 2,
    },
  );
  assert.equal(corrected.status, 200);
  const recheckKey = randomUUID();
  const recheckInput = { ...adHoc, parentId: coverageCheck.id };
  const recheck = await submit(recheckKey, recheckInput);
  assert.equal(recheck.status, 202);
  const child = await recheck.json();
  assert.notEqual(child.id, coverageCheck.id);
  assert.deepEqual(
    await (await submit(recheckKey, recheckInput)).json(),
    child,
  );
  assert.equal((await submit(recheckKey, adHoc)).status, 409);
  assert.equal((await submit(randomUUID(), recheckInput)).status, 409);
  const childDetail = await request(
    "GET",
    endpoint(a) + "/" + child.id,
    owner.cookie,
  );
  const childResult = await childDetail.json();
  assert.equal(childDetail.status, 200);
  assert.equal(childResult.parentId, coverageCheck.id);
  assert.equal(childResult.patientRevision, 3);
  assert.equal(childResult.executionState, "QUEUED");
  assert.deepEqual(
    await (await request("GET", detailPath, viewer.cookie)).json(),
    { ...result, contextCurrent: false },
  );
  assert.equal(
    (await submit(randomUUID(), { ...adHoc, parentId: child.id })).status,
    409,
  );
  assert.equal(
    (await submit(randomUUID(), { ...adHoc, parentId: randomUUID() })).status,
    404,
  );
  assert.equal(
    (
      await submit(randomUUID(), {
        ...adHoc,
        ...other,
        parentId: coverageCheck.id,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await submit(
        randomUUID(),
        { ...foreignBody, parentId: coverageCheck.id },
        b,
      )
    ).status,
    404,
  );
  const afterRecheck = await metrics();
  assert.equal(afterRecheck.primary, 2);
  assert.equal(afterRecheck.rechecks, 1);
  assert.equal(afterRecheck.rechecksCompleted, 0);

  // The original benefits request predates the demographic correction.
  // Even the legacy boolean dispatch command must refuse stale context.
  const claimed = await worker.query(
    "SELECT * FROM app.claim_benefits_verification()",
  );
  const lease = claimed.rows[0];
  assert.equal(lease.verification_id, first.id);
  const leaseArgs = [a, first.id, lease.lease_token];
  const dispatch = await worker.query(
    "SELECT app.begin_benefits_dispatch($1,$2,$3) AS accepted",
    leaseArgs,
  );
  assert.equal(dispatch.rows[0].accepted, false);
  const benefitItem = {
    metric: "COPAY",
    network: "IN_NETWORK",
    coverageLevel: "INDIVIDUAL",
    period: "PER_VISIT",
    total: 0,
    remaining: null,
  };
  const finalized = await worker.query(
    "SELECT app.complete_benefits_verification($1,$2,$3,'ACTIVE','MOCK',NULL,NULL,NULL,$4::jsonb) AS accepted",
    [...leaseArgs, JSON.stringify([benefitItem])],
  );
  assert.equal(finalized.rows[0].accepted, false);
  const benefitsPath = endpoint(a) + "/" + first.id;
  const read = await request("GET", benefitsPath, viewer.cookie);
  assert.equal(read.status, 200);
  const detailWithBenefits = await read.json();
  assert.equal(detailWithBenefits.executionState, "NEEDS_REVIEW");
  assert.equal(detailWithBenefits.failureCode, "CLINICAL_CONTEXT_CHANGED");
  assert.equal(detailWithBenefits.benefits, null);
  assert.equal(detailWithBenefits.evidence, null);
  assert.equal(
    JSON.stringify(detailWithBenefits).includes("TEST-ACTIVE"),
    false,
  );
  assert.equal(
    (await request("GET", endpoint(b) + "/" + first.id, owner.cookie)).status,
    404,
  );
  assert.equal((await request("GET", benefitsPath, null)).status, 401);

  const exportPath = endpoint(a) + "/export";
  const deniedExport = await request("POST", exportPath, viewer.cookie, {});
  assert.equal(deniedExport.status, 403);
  const downloaded = await request("POST", exportPath, owner.cookie, {
    kind: "BENEFITS",
  });
  assert.equal(downloaded.status, 200);
  assert.match(downloaded.headers.get("content-type"), /^text\/csv/);
  assert.match(downloaded.headers.get("cache-control"), /no-store/);
  const attachment = downloaded.headers.get("content-disposition");
  const exportId = /verifications-([0-9a-f-]+)\.csv/.exec(attachment)[1];
  const csv = await downloaded.text();
  assert.equal(csv.split("\r\n").length, 3);
  assert.ok(csv.includes(first.id));
  assert.ok(csv.includes("****TIVE"));
  assert.ok(csv.includes('"local_context_at_export"'));
  assert.ok(csv.includes('"HISTORICAL"'));
  assert.equal(csv.includes("TEST-ACTIVE"), false);
  assert.equal(csv.includes(coverageCheck.id), false);
  const auditExport = await admin.query(
    `SELECT actor_id,action FROM app.audit_events
      WHERE organization_id = $1 AND resource_id = $2`,
    [a, exportId],
  );
  assert.deepEqual(auditExport.rows, [
    { actor_id: owner.id, action: "VERIFICATION_EXPORTED" },
  ]);
  const searchExport = await request(
    "POST",
    endpoint(a) + "/search/export",
    owner.cookie,
    { searchBy: "MEMBER_ID", query: "TEST-ACTIVE", kind: "BENEFITS" },
  );
  assert.equal(searchExport.status, 200);
  assert.equal(await searchExport.text(), csv);
  const empty = await request(
    "POST",
    endpoint(b) + "/export",
    owner.cookie,
    {},
  );
  assert.equal(empty.status, 200);
  assert.equal((await empty.text()).split("\r\n").length, 2);
  assert.equal(
    (
      await request("POST", exportPath, owner.cookie, {
        after: coverageCheck.id,
      })
    ).status,
    400,
  );

  // Never release an export if its audit event cannot be committed.
  await admin.query(
    "REVOKE INSERT (organization_id,actor_id,action,resource_id) ON app.audit_events FROM clearcheck_api",
  );
  try {
    const failedExport = await request("POST", exportPath, owner.cookie, {});
    assert.equal(failedExport.status, 500);
    assert.equal(
      (failedExport.headers.get("content-type") ?? "").includes("text/csv"),
      false,
    );
  } finally {
    await admin.query(
      "GRANT INSERT (organization_id,actor_id,action,resource_id) ON app.audit_events TO clearcheck_api",
    );
  }
  const exportCount = await admin.query(
    "SELECT count(*)::int AS count FROM app.audit_events WHERE organization_id = $1 AND action = 'VERIFICATION_EXPORTED'",
    [a],
  );
  assert.equal(exportCount.rows[0].count, 2);

  // Terminal fixtures avoid the in-flight uniqueness constraint. Use a
  // single INSERT to exercise the boundary without 1000 HTTP mutations.
  await admin.query(
    `INSERT INTO app.verifications
       (organization_id,patient_id,policy_id,location_id,requested_by,
        kind,priority,patient_revision,service_date,execution_state,requested_at,finished_at)
     SELECT organization_id,patient_id,policy_id,location_id,requested_by,
        'COVERAGE','NORMAL',patient_revision,service_date,'FAILED',
        '2001-01-01T00:00:00.123456Z'::timestamptz,clock_timestamp()
     FROM app.verifications CROSS JOIN generate_series(1,1001)
     WHERE organization_id = $1 AND id = $2`,
    [a, coverageCheck.id],
  );
  const oversized = await request("POST", exportPath, owner.cookie, {});
  assert.equal(oversized.status, 400);
  assert.equal(
    (oversized.headers.get("content-type") ?? "").includes("text/csv"),
    false,
  );
  const afterOversized = await admin.query(
    "SELECT count(*)::int AS count FROM app.audit_events WHERE organization_id = $1 AND action = 'VERIFICATION_EXPORTED'",
    [a],
  );
  assert.equal(afterOversized.rows[0].count, 2);

  // All 1001 fixtures have the same microsecond-precision timestamp.
  // Traverse the complete keyset without omissions or duplicate rows.
  const fixedFilter = "?from=2001-01-01&through=2001-01-01";
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < 21; page++) {
    const suffix = cursor ? fixedFilter + "&after=" + cursor : fixedFilter;
    const resultPage = await list(suffix);
    for (const row of resultPage.verifications) {
      assert.equal(seen.has(row.id), false);
      seen.add(row.id);
    }
    cursor = resultPage.nextCursor;
    if (cursor === null) break;
  }
  assert.equal(cursor, null);
  assert.equal(seen.size, 1001);

  const auditPath = "/organizations/" + a + "/audit";
  assert.equal((await request("GET", auditPath, viewer.cookie)).status, 403);
  assert.equal((await request("GET", auditPath, null)).status, 401);
  const history = await request("GET", auditPath, owner.cookie);
  assert.equal(history.status, 200);
  const historyPage = await history.json();
  assert.ok(historyPage.events.length > 0);
  assert.ok(
    historyPage.events.some(
      (event) => event.action === "VERIFICATION_EXPORTED",
    ),
  );
  assert.ok(
    historyPage.events.some(
      (event) =>
        event.action === "VERIFICATION_COMPLETED" &&
        event.actorKind === "SYSTEM" &&
        event.actorId === null,
    ),
  );
  assert.equal(JSON.stringify(historyPage).includes("TEST-ACTIVE"), false);
  const otherHistory = await request(
    "GET",
    "/organizations/" + b + "/audit",
    owner.cookie,
  );
  assert.equal(otherHistory.status, 200);
  assert.equal(
    (await otherHistory.json()).events.some(
      (event) => event.resourceId === first.id,
    ),
    false,
  );
  const foreignCursor = await request(
    "GET",
    "/organizations/" + b + "/audit?after=" + historyPage.events[0].id,
    owner.cookie,
  );
  assert.equal(foreignCursor.status, 200);
  assert.deepEqual(await foreignCursor.json(), {
    events: [],
    nextCursor: null,
  });
  assert.equal(
    (await request("GET", auditPath + "?after=invalid", owner.cookie)).status,
    400,
  );
  await assert.rejects(
    worker.query("SELECT * FROM app.read_audit_history(NULL)"),
    { code: "42501" },
  );
});
