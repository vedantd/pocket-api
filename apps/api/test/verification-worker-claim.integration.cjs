const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { assertRestrictedWorkerRole } = require("../dist/worker/runtime-role");
const { assertRestrictedApiRole } = require("../dist/database/runtime-role");
const {
  claimBenefitsVerification,
  claimVerification,
} = require("../dist/worker/claim-verification");
const { processNextCoverage } = require("../dist/worker/process-next-coverage");
const { processNextBenefits } = require("../dist/worker/process-next-benefits");
const {
  MockBenefitsProvider,
} = require("../dist/worker/mock-benefits-provider");
const {
  MockCoverageProvider,
} = require("../dist/worker/mock-coverage-provider");
const {
  recoverVerificationLeases,
} = require("../dist/worker/recover-verification-leases");
const {
  beginBenefitsDispatch,
  beginDispatch,
  completeBenefitsVerification,
  completeVerification,
  finishVerification,
} = require("../dist/worker/verification-transitions");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("restricted workers claim distinct jobs and atomically audit ownership", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const policy = await admin.query(
    `SELECT p.polcmd, p.polroles = ARRAY[c.relowner] AS owner_only,
       c.relforcerowsecurity
     FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.oid = 'app.verification_coverage_evidence'::regclass
       AND p.polname = 'verification_evidence_owner_insert'`,
  );
  assert.deepEqual(policy.rows, [
    { polcmd: "a", owner_only: true, relforcerowsecurity: true },
  ]);
  const roles = [];
  const connections = [];
  t.after(async () => {
    try {
      for (const db of connections) await db.onApplicationShutdown();
      for (const role of roles) await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });
  async function login(group) {
    const role = "claim_" + randomUUID().replaceAll("-", "");
    const password = randomUUID().replaceAll("-", "");
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE ${group}`,
    );
    roles.push(role);
    const runtime = new URL(url);
    runtime.username = role;
    runtime.password = password;
    const db = new Database(runtime.toString());
    connections.push(db);
    return db;
  }
  const worker = await login("clearcheck_worker");
  const other = await login("clearcheck_worker");
  const api = await login("clearcheck_api");
  const scaler = await login("clearcheck_scaler");
  await assert.rejects(assertRestrictedApiRole(scaler));
  await assert.rejects(assertRestrictedWorkerRole(scaler));
  const metrics = async () => {
    const { rows } = await scaler.query(
      "SELECT * FROM app.verification_queue_metrics()",
    );
    return Object.fromEntries(
      Object.entries(rows[0]).map(([key, value]) => [key, Number(value)]),
    );
  };
  const baseline = await metrics();
  for (const sql of [
    "SELECT * FROM app.verifications",
    "SELECT * FROM app.verification_inputs",
    "SELECT * FROM app.patients",
    "SELECT * FROM app.claim_verification()",
    "SELECT * FROM app.claim_benefits_verification()",
    "SELECT * FROM app.recover_verification_leases()",
    "UPDATE app.verifications SET execution_state = 'FAILED'",
  ]) {
    await assert.rejects(scaler.query(sql), { code: "42501" });
  }
  for (const db of [api, worker]) {
    await assert.rejects(
      db.query("SELECT * FROM app.verification_queue_metrics()"),
      { code: "42501" },
    );
  }
  await assertRestrictedWorkerRole(worker);
  await assertRestrictedWorkerRole(other);
  await assert.rejects(assertRestrictedWorkerRole(api));
  await assert.rejects(assertRestrictedWorkerRole(admin));

  // Fixtures predate ordinary HTTP submissions, so the shared test database
  // has deterministic claim order even if earlier tests left queued jobs.
  const actor = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [actor, actor + "@example.invalid"],
  );
  async function seed(priority, requestedAt, options = {}) {
    const org = randomUUID();
    const patient = randomUUID();
    const policy = randomUUID();
    const id = randomUUID();
    await admin.transaction(async (c) => {
      await c.query(
        "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'Synthetic clinic','1234567893',$2)",
        [org, actor],
      );
      await c.query(
        "INSERT INTO app.clinic_locations (organization_id,id,name,is_default) VALUES ($1,$1,'Main location',true)",
        [org],
      );
      await c.query(
        "INSERT INTO app.patients (organization_id,id,first_name,last_name,date_of_birth) VALUES ($1,$2,'Synthetic','Patient','1990-01-01')",
        [org, patient],
      );
      await c.query(
        `INSERT INTO app.insurance_policies
         (organization_id,id,patient_id,payer_id,payer_name,member_id,relationship,priority)
         VALUES ($1,$2,$3,'MOCK','Mock payer',$4,'self',1)`,
        [org, policy, patient, options.memberId ?? "TEST-1234"],
      );
      await c.query(
        `INSERT INTO app.verifications
         (organization_id,id,patient_id,policy_id,location_id,requested_by,kind,
          priority,patient_revision,service_date,idempotency_key,request_hash,requested_at,available_at,service_type)
         VALUES ($1,$2,$3,$4,$1,$5,$10,$6,1,'2026-12-04',$7,$8,$9,$9,$11)`,
        [
          org,
          id,
          patient,
          policy,
          actor,
          priority,
          randomUUID(),
          Buffer.alloc(32),
          requestedAt,
          options.kind ?? "COVERAGE",
          options.kind === "BENEFITS" ? "PT" : null,
        ],
      );
      const person = {
        firstName: "Synthetic",
        lastName: "Patient",
        dateOfBirth: "1990-01-01",
      };
      const snapshot = options.memberId
        ? {
            clinic: { id: org, name: "Synthetic clinic", npi: "1234567893" },
            location: { id: org, name: "Main location" },
            patient: { id: patient, revision: 1, ...person },
            policy: {
              id: options.wrongPolicy ? randomUUID() : policy,
              payerId: "MOCK",
              payerName: "Mock payer",
              memberId: options.memberId,
              groupNumber: null,
              relationship: "self",
              subscriber: person,
            },
            appointment: null,
            serviceDate: "2026-12-04",
            serviceType: options.kind === "BENEFITS" ? "PT" : null,
            kind: options.kind ?? "COVERAGE",
          }
        : { synthetic: id };
      await c.query(
        "INSERT INTO app.verification_inputs (organization_id,verification_id,schema_version,snapshot) VALUES ($1,$2,1,$3)",
        [org, id, snapshot],
      );
    });
    return { org, id };
  }
  const benefits = await seed("NORMAL", "1990-01-01T00:00:00Z", {
    kind: "BENEFITS",
    memberId: "TEST-ACTIVE",
  });
  const oldest = await seed("NORMAL", "2000-01-01T00:00:00Z");
  const urgent = await seed("SAME_DAY", "2000-01-01T00:20:00Z");
  const normal = await seed("NORMAL", "2000-01-01T00:10:00Z");
  const seeded = await metrics();
  assert.equal(seeded.ready_jobs, baseline.ready_jobs + 4);
  assert.ok(seeded.oldest_ready_seconds > 0);
  // An aborted claim is not durable and must not leave a system audit event.
  await assert.rejects(
    worker.transaction(async (c) => {
      const result = await c.query("SELECT * FROM app.claim_verification()");
      assert.equal(result.rows[0].verification_id, oldest.id);
      throw new Error("synthetic rollback");
    }),
    /synthetic rollback/,
  );
  const first = await claimVerification(worker);
  assert.equal(first.verificationId, oldest.id);
  assert.equal(first.organizationId, oldest.org);
  assert.equal(first.attemptCount, 1);
  assert.equal(first.schemaVersion, 1);
  assert.deepEqual(first.snapshot, { synthetic: oldest.id });
  assert.ok(first.leaseExpiresAt instanceof Date);
  const claims = await Promise.all([
    claimVerification(worker),
    claimVerification(other),
  ]);
  assert.deepEqual(
    claims.map((claim) => claim.verificationId).sort(),
    [urgent.id, normal.id].sort(),
  );
  assert.equal(new Set([first, ...claims].map((c) => c.leaseToken)).size, 3);
  const claimedMetrics = await metrics();
  assert.equal(claimedMetrics.ready_jobs, seeded.ready_jobs - 3);
  assert.equal(claimedMetrics.processing_jobs, seeded.processing_jobs + 3);
  for (const fixture of [oldest, urgent, normal]) {
    const result = await admin.query(
      `SELECT execution_state,attempt_count,lease_token FROM app.verifications
       WHERE organization_id = $1 AND id = $2`,
      [fixture.org, fixture.id],
    );
    assert.equal(result.rows[0].execution_state, "PROCESSING");
    assert.equal(result.rows[0].attempt_count, 1);
    assert.ok(result.rows[0].lease_token);
    const events = await admin.query(
      "SELECT actor_kind,actor_id,action FROM app.audit_events WHERE organization_id = $1 AND resource_id = $2",
      [fixture.org, fixture.id],
    );
    assert.deepEqual(events.rows, [
      { actor_kind: "SYSTEM", actor_id: null, action: "VERIFICATION_CLAIMED" },
    ]);
  }
  for (const sql of [
    "SELECT * FROM app.verifications",
    "SELECT snapshot FROM app.verification_inputs",
    "UPDATE app.verifications SET execution_state = 'COMPLETED'",
    "SELECT * FROM app.patients",
  ]) {
    await assert.rejects(worker.query(sql), { code: "42501" });
  }
  await assert.rejects(api.query("SELECT * FROM app.claim_verification()"), {
    code: "42501",
  });
  await assert.rejects(api.query("SELECT lease_token FROM app.verifications"), {
    code: "42501",
  });
  const active = {
    coverage: "ACTIVE",
    provider: "MOCK",
    providerReference: "synthetic-reference",
    effectiveDate: "2026-01-01",
    terminationDate: null,
  };
  const stale = { ...first, leaseToken: randomUUID() };
  assert.equal(await beginDispatch(other, stale), false);
  assert.equal(await completeVerification(other, stale, active), false);
  assert.equal(await completeVerification(worker, first, active), false);
  assert.equal(await beginDispatch(worker, first), true);
  assert.equal(await beginDispatch(other, first), false);
  const params = [first.organizationId, first.verificationId, first.leaseToken];
  await assert.rejects(
    worker.query(
      "SELECT app.finish_verification_internal($1,$2,$3,'COMPLETED','ACTIVE',NULL)",
      params,
    ),
    { code: "42501" },
  );
  await assert.rejects(
    worker.query(
      "SELECT app.finish_verification($1,$2,$3,'COMPLETED','ACTIVE',NULL)",
      params,
    ),
    { code: "22023" },
  );
  await assert.rejects(completeVerification(api, first, active), {
    code: "42501",
  });
  await assert.rejects(
    completeVerification(worker, first, { ...active, provider: "INVALID" }),
    { code: "23514" },
  );
  const rolledBack = await admin.query(
    "SELECT execution_state,lease_token FROM app.verifications WHERE organization_id = $1 AND id = $2",
    params.slice(0, 2),
  );
  assert.deepEqual(rolledBack.rows[0], {
    execution_state: "PROCESSING",
    lease_token: first.leaseToken,
  });
  assert.equal(await completeVerification(worker, first, active), true);
  assert.equal(await completeVerification(other, first, active), false);
  const terminal = await admin.query(
    `SELECT execution_state,coverage_state,lease_token,finished_at
     FROM app.verifications WHERE organization_id = $1 AND id = $2`,
    [first.organizationId, first.verificationId],
  );
  assert.equal(terminal.rows[0].execution_state, "COMPLETED");
  assert.equal(terminal.rows[0].coverage_state, "ACTIVE");
  assert.equal(terminal.rows[0].lease_token, null);
  assert.ok(terminal.rows[0].finished_at);
  const evidence = await admin.query(
    `SELECT schema_version,provider,provider_reference,
       to_char(effective_date,'YYYY-MM-DD') AS effective_date,termination_date
     FROM app.verification_coverage_evidence
     WHERE organization_id = $1 AND verification_id = $2`,
    params.slice(0, 2),
  );
  assert.deepEqual(evidence.rows, [
    {
      schema_version: 1,
      provider: "MOCK",
      provider_reference: "synthetic-reference",
      effective_date: "2026-01-01",
      termination_date: null,
    },
  ]);
  for (const db of [api, worker]) {
    await assert.rejects(
      db.query("SELECT * FROM app.verification_coverage_evidence"),
      { code: "42501" },
    );
  }
  const events = await admin.query(
    "SELECT action FROM app.audit_events WHERE organization_id = $1 AND resource_id = $2 ORDER BY occurred_at,id",
    [first.organizationId, first.verificationId],
  );
  assert.deepEqual(
    events.rows.map((row) => row.action),
    [
      "VERIFICATION_CLAIMED",
      "VERIFICATION_DISPATCH_STARTED",
      "VERIFICATION_COMPLETED",
    ],
  );
  const invalid = {
    execution: "FAILED",
    coverage: "UNKNOWN",
    failure: "INVALID_SNAPSHOT",
  };
  assert.equal(await finishVerification(worker, claims[0], invalid), true);
  await admin.query(
    "UPDATE app.verifications SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE organization_id = $1 AND id = $2",
    [claims[1].organizationId, claims[1].verificationId],
  );
  assert.equal(await beginDispatch(worker, claims[1]), false);
  assert.equal(await finishVerification(worker, claims[1], invalid), false);
  await assert.rejects(beginDispatch(api, claims[1]), { code: "42501" });
  // The undispatched expired claim can be recovered, but its old token cannot.
  const recovery = await recoverVerificationLeases(worker);
  assert.equal(recovery.requeued, 1);
  assert.equal(recovery.exhausted, 0);
  assert.equal(recovery.needsReview, 0);
  const retry = claims[1];
  const pending = await admin.query(
    `SELECT execution_state,attempt_count,lease_token,
       available_at > clock_timestamp() AS delayed
     FROM app.verifications WHERE organization_id = $1 AND id = $2`,
    [retry.organizationId, retry.verificationId],
  );
  assert.deepEqual(pending.rows[0], {
    execution_state: "QUEUED",
    attempt_count: 1,
    lease_token: null,
    delayed: true,
  });
  assert.equal(await beginDispatch(worker, retry), false);
  await admin.query(
    "UPDATE app.verifications SET available_at = clock_timestamp() - interval '1 second' WHERE organization_id = $1 AND id = $2",
    [retry.organizationId, retry.verificationId],
  );
  const second = await claimVerification(other);
  assert.equal(second.verificationId, retry.verificationId);
  assert.equal(second.attemptCount, 2);
  assert.notEqual(second.leaseToken, retry.leaseToken);
  assert.equal(await finishVerification(worker, retry, invalid), false);
  assert.equal(await beginDispatch(other, second), true);

  const limit = await seed("NORMAL", "1999-01-01T00:00:00Z");
  await admin.query(
    "UPDATE app.verifications SET attempt_count = 2 WHERE organization_id = $1 AND id = $2",
    [limit.org, limit.id],
  );
  const third = await claimVerification(worker);
  assert.equal(third.verificationId, limit.id);
  assert.equal(third.attemptCount, 3);
  for (const lease of [second, third]) {
    await admin.query(
      "UPDATE app.verifications SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE organization_id = $1 AND id = $2",
      [lease.organizationId, lease.verificationId],
    );
  }
  const sweeps = await Promise.all([
    recoverVerificationLeases(worker),
    recoverVerificationLeases(other),
  ]);
  assert.equal(
    sweeps.reduce((n, r) => n + r.needsReview, 0),
    1,
  );
  assert.equal(
    sweeps.reduce((n, r) => n + r.exhausted, 0),
    1,
  );
  assert.equal(
    sweeps.reduce((n, r) => n + r.requeued, 0),
    0,
  );
  for (const [lease, state, failure] of [
    [second, "NEEDS_REVIEW", "LEASE_EXPIRED"],
    [third, "FAILED", "ATTEMPTS_EXHAUSTED"],
  ]) {
    const result = await admin.query(
      `SELECT execution_state,coverage_state,failure_code,lease_token,finished_at
       FROM app.verifications WHERE organization_id = $1 AND id = $2`,
      [lease.organizationId, lease.verificationId],
    );
    const row = result.rows[0];
    assert.equal(row.execution_state, state);
    assert.equal(row.coverage_state, "UNKNOWN");
    assert.equal(row.failure_code, failure);
    assert.equal(row.lease_token, null);
    assert.ok(row.finished_at);
    assert.equal(await completeVerification(worker, lease, active), false);
    const events = await admin.query(
      "SELECT count(*)::int AS count FROM app.audit_events WHERE organization_id = $1 AND resource_id = $2 AND action = $3",
      [lease.organizationId, lease.verificationId, "VERIFICATION_" + state],
    );
    assert.equal(events.rows[0].count, 1);
  }
  await assert.rejects(recoverVerificationLeases(api), { code: "42501" });

  // The coverage-only worker must not consume the earlier benefits request.
  const pendingBenefits = await admin.query(
    "SELECT execution_state,attempt_count FROM app.verifications WHERE organization_id = $1 AND id = $2",
    [benefits.org, benefits.id],
  );
  assert.deepEqual(pendingBenefits.rows[0], {
    execution_state: "QUEUED",
    attempt_count: 0,
  });

  const short = await seed("NORMAL", "1998-01-01T00:00:00Z");
  const shortLease = await claimVerification(worker);
  assert.equal(shortLease.verificationId, short.id);
  await admin.query(
    "UPDATE app.verifications SET lease_expires_at = clock_timestamp() + interval '10 seconds' WHERE organization_id = $1 AND id = $2",
    [short.org, short.id],
  );
  assert.equal(await beginDispatch(worker, shortLease), false);
  assert.equal(await finishVerification(worker, shortLease, invalid), true);

  const provider = new MockCoverageProvider();
  for (const [memberId, result, execution, coverage, failure] of [
    ["TEST-ACTIVE", "COMPLETED", "COMPLETED", "ACTIVE", null],
    ["TEST-INACTIVE", "COMPLETED", "COMPLETED", "INACTIVE", null],
    ["TEST-UNKNOWN", "COMPLETED", "COMPLETED", "UNKNOWN", null],
    ["UNKNOWN-ID", "FAILED", "FAILED", "UNKNOWN", "PROVIDER_REJECTED"],
    [
      "TEST-UNCERTAIN",
      "NEEDS_REVIEW",
      "NEEDS_REVIEW",
      "UNKNOWN",
      "PROVIDER_UNCERTAIN",
    ],
  ]) {
    const fixture = await seed("NORMAL", "1997-01-01T00:00:00Z", {
      memberId,
    });
    assert.equal(await processNextCoverage(worker, provider), result);
    const row = await admin.query(
      "SELECT execution_state,coverage_state,failure_code FROM app.verifications WHERE organization_id = $1 AND id = $2",
      [fixture.org, fixture.id],
    );
    assert.deepEqual(row.rows[0], {
      execution_state: execution,
      coverage_state: coverage,
      failure_code: failure,
    });
    const stored = await admin.query(
      "SELECT count(*)::int AS count FROM app.verification_coverage_evidence WHERE organization_id = $1 AND verification_id = $2",
      [fixture.org, fixture.id],
    );
    assert.equal(stored.rows[0].count, execution === "COMPLETED" ? 1 : 0);
  }
  const malformed = await seed("NORMAL", "1997-01-01T00:00:00Z");
  let calls = 0;
  const throwing = {
    async verify() {
      calls++;
      throw new Error("synthetic provider error");
    },
  };
  assert.equal(await processNextCoverage(worker, throwing), "FAILED");
  assert.equal(calls, 0);
  const malformedState = await admin.query(
    "SELECT failure_code,dispatch_started_at FROM app.verifications WHERE organization_id = $1 AND id = $2",
    [malformed.org, malformed.id],
  );
  assert.deepEqual(malformedState.rows[0], {
    failure_code: "INVALID_SNAPSHOT",
    dispatch_started_at: null,
  });

  const mismatched = await seed("NORMAL", "1997-01-01T00:00:00Z", {
    memberId: "TEST-ACTIVE",
    wrongPolicy: true,
  });
  assert.equal(await processNextCoverage(worker, throwing), "FAILED");
  assert.equal(calls, 0);
  const mismatchState = await admin.query(
    "SELECT failure_code,dispatch_started_at FROM app.verifications WHERE organization_id = $1 AND id = $2",
    [mismatched.org, mismatched.id],
  );
  assert.deepEqual(mismatchState.rows[0], {
    failure_code: "INVALID_SNAPSHOT",
    dispatch_started_at: null,
  });

  await seed("NORMAL", "1997-01-01T00:00:00Z", {
    memberId: "TEST-ACTIVE",
  });
  assert.equal(await processNextCoverage(worker, throwing), "NEEDS_REVIEW");
  assert.equal(calls, 1);

  const timeout = await seed("NORMAL", "1997-01-01T00:00:00Z", {
    memberId: "TEST-ACTIVE",
  });
  let signal;
  const hanging = {
    verify(request) {
      signal = request.signal;
      return new Promise(() => {});
    },
  };
  assert.equal(await processNextCoverage(worker, hanging, 5), "NEEDS_REVIEW");
  assert.equal(signal.aborted, true);
  const timeoutState = await admin.query(
    "SELECT execution_state,failure_code FROM app.verifications WHERE organization_id = $1 AND id = $2",
    [timeout.org, timeout.id],
  );
  assert.deepEqual(timeoutState.rows[0], {
    execution_state: "NEEDS_REVIEW",
    failure_code: "PROVIDER_UNCERTAIN",
  });

  // Seed a terminal benefits fixture as the migration owner. Runtime
  // completion and retrieval are intentionally not granted in this slice.
  const benefitFixture = await seed("NORMAL", "1997-01-01T00:00:00Z", {
    kind: "BENEFITS",
    memberId: "TEST-ACTIVE",
  });
  await admin.transaction(async (client) => {
    await client.query(
      "UPDATE app.verifications SET execution_state = 'COMPLETED', coverage_state = 'ACTIVE', finished_at = clock_timestamp() WHERE organization_id = $1 AND id = $2",
      [benefitFixture.org, benefitFixture.id],
    );
    await client.query(
      "INSERT INTO app.verification_coverage_evidence (organization_id,verification_id,provider) VALUES ($1,$2,'MOCK')",
      [benefitFixture.org, benefitFixture.id],
    );
  });
  const insertBenefit = (db, metric, total, remaining) =>
    db.query(
      `INSERT INTO app.verification_benefit_items
       (organization_id,verification_id,metric,network,coverage_level,period,total,remaining)
       VALUES ($1,$2,$3,'IN_NETWORK','INDIVIDUAL','CALENDAR_YEAR',$4,$5)`,
      [benefitFixture.org, benefitFixture.id, metric, total, remaining],
    );
  await insertBenefit(admin, "COPAY", 0, null);
  await insertBenefit(admin, "DEDUCTIBLE", 50000, 12000);
  await insertBenefit(admin, "VISIT_LIMIT", null, 5);
  for (const [metric, total, remaining] of [
    ["COINSURANCE", 10001, null],
    ["OUT_OF_POCKET", 100, 101],
    ["OUT_OF_POCKET", null, null],
    ["OUT_OF_POCKET", -1, null],
    ["COPAY", 100, 5],
  ]) {
    await assert.rejects(insertBenefit(admin, metric, total, remaining), {
      code: "23514",
    });
  }
  await assert.rejects(insertBenefit(admin, "COPAY", 1000, null), {
    code: "23505",
  });
  for (const db of [worker, api]) {
    await assert.rejects(insertBenefit(db, "COINSURANCE", 2000, null), {
      code: "42501",
    });
    await assert.rejects(
      db.query("SELECT * FROM app.verification_benefit_items"),
      { code: "42501" },
    );
  }
  // Without tenant context even the permitted API columns return no rows.
  const unscoped = await api.query(
    "SELECT metric FROM app.verification_benefit_items",
  );
  assert.deepEqual(unscoped.rows, []);
  await assert.rejects(
    worker.query("SELECT metric FROM app.verification_benefit_items"),
    { code: "42501" },
  );
  const items = await admin.query(
    `SELECT metric,total,remaining FROM app.verification_benefit_items
     WHERE organization_id = $1 AND verification_id = $2 ORDER BY metric`,
    [benefitFixture.org, benefitFixture.id],
  );
  assert.deepEqual(items.rows, [
    { metric: "COPAY", total: 0, remaining: null },
    { metric: "DEDUCTIBLE", total: 50000, remaining: 12000 },
    { metric: "VISIT_LIMIT", total: null, remaining: 5 },
  ]);

  const fixture = await seed("NORMAL", "1997-01-01T00:00:00Z", {
    kind: "BENEFITS",
    memberId: "TEST-ACTIVE",
  });
  const lease = {
    organizationId: fixture.org,
    verificationId: fixture.id,
    leaseToken: randomUUID(),
  };
  // The benefits claim/dispatch path is not enabled yet. Seed a lease to
  // exercise only the atomic terminal command using a restricted worker.
  await admin.query(
    `UPDATE app.verifications SET execution_state = 'PROCESSING',
       lease_token = $3,lease_expires_at = clock_timestamp() + interval '60 seconds',
       attempt_count = 1,dispatch_started_at = clock_timestamp()
     WHERE organization_id = $1 AND id = $2`,
    [fixture.org, fixture.id, lease.leaseToken],
  );
  const item = {
    metric: "COPAY",
    network: "IN_NETWORK",
    coverageLevel: "INDIVIDUAL",
    period: "PER_VISIT",
    total: 0,
    remaining: null,
  };
  const result = { ...active, items: [item] };
  await assert.rejects(completeBenefitsVerification(api, lease, result), {
    code: "42501",
  });
  assert.equal(await completeVerification(worker, lease, active), false);
  assert.equal(
    await completeBenefitsVerification(
      worker,
      { ...lease, leaseToken: randomUUID() },
      result,
    ),
    false,
  );
  for (const [items, code] of [
    [[], "22023"],
    [[{ ...item, total: 1.5 }], "22023"],
    [[{ ...item, total: "0" }], "22023"],
    [[{ ...item, raw: "synthetic" }], "22023"],
    [[{ ...item, total: 100, remaining: 20 }], "23514"],
    [[item, item], "23505"],
  ]) {
    await assert.rejects(
      completeBenefitsVerification(worker, lease, { ...result, items }),
      { code },
    );
  }
  const benefitsRolledBack = await admin.query(
    `SELECT execution_state,
       (SELECT count(*)::int FROM app.verification_coverage_evidence e
         WHERE e.organization_id = v.organization_id AND e.verification_id = v.id) AS evidence,
       (SELECT count(*)::int FROM app.verification_benefit_items i
         WHERE i.organization_id = v.organization_id AND i.verification_id = v.id) AS items,
       (SELECT count(*)::int FROM app.audit_events a
         WHERE a.organization_id = v.organization_id AND a.resource_id = v.id
           AND a.action = 'VERIFICATION_COMPLETED') AS events
     FROM app.verifications v WHERE v.organization_id = $1 AND v.id = $2`,
    [fixture.org, fixture.id],
  );
  assert.deepEqual(benefitsRolledBack.rows[0], {
    execution_state: "PROCESSING",
    evidence: 0,
    items: 0,
    events: 0,
  });
  assert.equal(await completeBenefitsVerification(worker, lease, result), true);
  assert.equal(
    await completeBenefitsVerification(worker, lease, result),
    false,
  );
  const committed = await admin.query(
    `SELECT v.execution_state,v.coverage_state,i.total,i.remaining
       FROM app.verifications v JOIN app.verification_benefit_items i
       ON i.organization_id = v.organization_id AND i.verification_id = v.id
       WHERE v.organization_id = $1 AND v.id = $2`,
    [fixture.org, fixture.id],
  );
  assert.deepEqual(committed.rows, [
    {
      execution_state: "COMPLETED",
      coverage_state: "ACTIVE",
      total: 0,
      remaining: null,
    },
  ]);
  const event = await admin.query(
    "SELECT count(*)::int AS count FROM app.audit_events WHERE organization_id = $1 AND resource_id = $2 AND action = 'VERIFICATION_COMPLETED'",
    [fixture.org, fixture.id],
  );
  assert.equal(event.rows[0].count, 1);

  // The old coverage loop has left the oldest benefits job untouched.
  await assert.rejects(claimBenefitsVerification(api), { code: "42501" });
  const benefitClaim = await claimBenefitsVerification(worker);
  assert.equal(benefitClaim.verificationId, benefits.id);
  assert.equal(benefitClaim.attemptCount, 1);
  const contextMatches = async (db, claim) => {
    const checked = await db.query(
      "SELECT app.benefits_snapshot_matches_context($1,$2,$3) AS accepted",
      [claim.organizationId, claim.verificationId, claim.leaseToken],
    );
    return checked.rows[0].accepted;
  };
  assert.equal(await contextMatches(worker, benefitClaim), true);
  await assert.rejects(contextMatches(api, benefitClaim), { code: "42501" });
  const staleBenefitClaim = { ...benefitClaim, leaseToken: randomUUID() };
  assert.equal(await contextMatches(worker, staleBenefitClaim), false);
  assert.equal(await beginDispatch(worker, benefitClaim), false);
  assert.equal(await beginBenefitsDispatch(worker, staleBenefitClaim), false);
  await assert.rejects(beginBenefitsDispatch(api, benefitClaim), {
    code: "42501",
  });
  assert.equal(await beginBenefitsDispatch(worker, benefitClaim), true);
  assert.equal(await beginBenefitsDispatch(worker, benefitClaim), false);
  assert.equal(await completeVerification(worker, benefitClaim, active), false);
  assert.equal(
    await completeBenefitsVerification(worker, benefitClaim, result),
    true,
  );

  const benefitsProvider = new MockBenefitsProvider();
  for (const [memberId, outcome, coverage, count] of [
    ["TEST-ACTIVE", "COMPLETED", "ACTIVE", 5],
    ["TEST-INACTIVE", "COMPLETED", "INACTIVE", 0],
    ["TEST-UNKNOWN", "NEEDS_REVIEW", "UNKNOWN", 0],
    ["TEST-UNCERTAIN", "NEEDS_REVIEW", "UNKNOWN", 0],
    ["UNSUPPORTED", "FAILED", "UNKNOWN", 0],
  ]) {
    const job = await seed("NORMAL", "1996-01-01T00:00:00Z", {
      kind: "BENEFITS",
      memberId,
    });
    assert.equal(await processNextBenefits(worker, benefitsProvider), outcome);
    const state = await admin.query(
      `SELECT execution_state,coverage_state,
        (SELECT count(*)::int FROM app.verification_benefit_items i
         WHERE i.organization_id = v.organization_id AND i.verification_id = v.id) AS items
       FROM app.verifications v WHERE organization_id = $1 AND id = $2`,
      [job.org, job.id],
    );
    assert.deepEqual(state.rows[0], {
      execution_state: outcome,
      coverage_state: coverage,
      items: count,
    });
  }

  const badContext = await seed("NORMAL", "1996-01-01T00:00:00Z", {
    kind: "BENEFITS",
    memberId: "TEST-ACTIVE",
    wrongPolicy: true,
  });
  let benefitCalls = 0;
  const malformedProvider = {
    name: "MOCK",
    async verify() {
      benefitCalls++;
      return { kind: "EVIDENCE", evidence: { raw: "synthetic" } };
    },
  };
  assert.equal(await processNextBenefits(worker, malformedProvider), "FAILED");
  assert.equal(benefitCalls, 0);
  const badState = await admin.query(
    "SELECT failure_code,dispatch_started_at FROM app.verifications WHERE organization_id = $1 AND id = $2",
    [badContext.org, badContext.id],
  );
  assert.deepEqual(badState.rows[0], {
    failure_code: "INVALID_SNAPSHOT",
    dispatch_started_at: null,
  });

  await seed("NORMAL", "1996-01-01T00:00:00Z", {
    kind: "BENEFITS",
    memberId: "TEST-ACTIVE",
  });
  assert.equal(
    await processNextBenefits(worker, malformedProvider),
    "NEEDS_REVIEW",
  );
  assert.equal(benefitCalls, 1);

  await seed("NORMAL", "1996-01-01T00:00:00Z", {
    kind: "BENEFITS",
    memberId: "TEST-ACTIVE",
  });
  let benefitSignal;
  const slowBenefits = {
    name: "MOCK",
    verify(input) {
      benefitSignal = input.signal;
      return new Promise(() => {});
    },
  };
  assert.equal(
    await processNextBenefits(worker, slowBenefits, 5),
    "NEEDS_REVIEW",
  );
  assert.equal(benefitSignal.aborted, true);
});
