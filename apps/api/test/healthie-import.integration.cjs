const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");

const {
  readHealthieConnectionScope,
} = require("../dist/ehr/providers/healthie/healthie-context");

const {
  importHealthieVisit,
} = require("../dist/ehr/providers/healthie/healthie-import");

const {
  VerificationsService,
} = require("../dist/verifications/verifications.service");

const {
  syncHealthieSandbox,
} = require("../dist/ehr/providers/healthie/healthie-sync");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("Healthie clinical import commits source history atomically and rejects stale changes", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "ehr_config_" + randomUUID().replaceAll("-", "");
  const password = randomUUID().replaceAll("-", "");
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' IN ROLE clearcheck_api`,
  );
  const runtime = new URL(url);
  runtime.username = role;
  runtime.password = password;
  const db = new Database(runtime.toString());
  t.after(async () => {
    try {
      await db.onApplicationShutdown();
      await admin.query(`DROP ROLE "${role}"`);
    } finally {
      await admin.onApplicationShutdown();
    }
  });

  const actor = randomUUID();
  const a = randomUUID();
  const b = randomUUID();
  await admin.query(
    "INSERT INTO app.users (id,email,password_hash,email_verified_at) VALUES ($1,$2,'synthetic',now())",
    [actor, actor + "@example.invalid"],
  );
  await admin.query(
    "INSERT INTO app.organizations (id,name,npi,created_by) VALUES ($1,'EHR A','1234567893',$3),($2,'EHR B','1234567893',$3)",
    [a, b, actor],
  );
  await admin.query(
    "INSERT INTO app.organization_memberships (organization_id,user_id,role) VALUES ($1,$3,'owner'),($2,$3,'owner')",
    [a, b, actor],
  );
  const tenant = new TenantDatabase(db);
  const run = (org, fn) => tenant.run(actor, org, "organization:manage", fn);
  const connection = async (org) =>
    run(org, async (c) => {
      const result = await c.query(
        "INSERT INTO app.ehr_connections (organization_id,source_key) VALUES ($1,'healthie') RETURNING id",
        [org],
      );
      return result.rows[0].id;
    });
  const first = await connection(a);
  const second = await connection(b);
  const external = randomUUID();
  const credential = randomUUID();
  const configure = (org, id, source, reference, environment = "sandbox") =>
    run(org, (c) =>
      c.query(
        `INSERT INTO app.ehr_connection_configurations
          (organization_id,connection_id,provider,environment,external_organization_id,credential_reference)
          VALUES ($1,$2,'healthie',$3,$4,$5)`,
        [org, id, environment, source, reference],
      ),
    );
  await configure(a, first, external, credential);
  await assert.rejects(configure(b, second, external, randomUUID()), {
    code: "23505",
  });
  await assert.rejects(configure(b, second, randomUUID(), credential), {
    code: "23505",
  });
  await assert.rejects(
    configure(b, second, randomUUID(), randomUUID(), "production"),
    { code: "23514" },
  );
  await assert.rejects(configure(a, second, randomUUID(), randomUUID()), {
    code: "23503",
  });
  await configure(b, second, randomUUID(), randomUUID());

  const payer = (org, id, provider = "mock", payerId = "MOCK") =>
    run(org, (c) =>
      c.query(
        `INSERT INTO app.ehr_payer_mappings
          (organization_id,connection_id,external_plan_id,external_payer_id,
           eligibility_provider,eligibility_payer_id,payer_name)
          VALUES ($1,$2,'plan-1','payer-1',$3,$4,'Synthetic payer')`,
        [org, id, provider, payerId],
      ),
    );
  const service = (org, id, type = "PT") =>
    run(org, (c) =>
      c.query(
        `INSERT INTO app.ehr_service_mappings
          (organization_id,connection_id,external_type_id,service_type,time_zone)
          VALUES ($1,$2,'type-1',$3,'America/New_York')`,
        [org, id, type],
      ),
    );
  await payer(a, first);
  await payer(b, second);
  await service(a, first);
  await service(b, second);
  await assert.rejects(payer(a, second), { code: "23503" });
  await assert.rejects(service(a, second), { code: "23503" });
  await assert.rejects(payer(a, first, "stedi", "MOCK"), { code: "23514" });
  await assert.rejects(service(a, first, "UNKNOWN"), { code: "23514" });

  const scope = await readHealthieConnectionScope(tenant, actor, a, first);
  assert.deepEqual(scope, {
    connectionId: first,
    externalOrganizationId: external,
    credentialReference: credential,
  });
  const now = new Date("2026-12-05T12:00:00Z");
  const patient = {
    externalId: "200",
    active: true,
    firstName: "Synthetic",
    lastName: "Patient",
    dateOfBirth: "1990-02-28",
  };
  const policy = {
    externalId: "300",
    externalPatientId: "200",
    externalPlanId: "plan-1",
    sourcePayerId: "payer-1",
    sourcePayerName: "Synthetic payer",
    memberId: "TEST-ACTIVE",
    groupNumber: null,
    sourceRelationship: "Self",
    subscriberFirstName: "Synthetic",
    subscriberLastName: "Patient",
    subscriberDateOfBirth: "1990-02-28",
    sourcePriority: "primary",
    effectiveStart: null,
    effectiveEnd: null,
    sourceUpdatedAt: "2026-12-01T12:00:00.123456789Z",
  };
  const appointment = {
    externalId: "500",
    externalPatientId: "200",
    externalTypeId: "type-1",
    scheduledAt: "2026-12-08T15:00:00Z",
    sourceUpdatedAt: "2026-12-01T12:00:00.123456789Z",
    sourceStatus: null,
    providerConfirmed: true,
    clientConfirmed: true,
  };
  const perform = (p = policy, visit = appointment, org = a, ctx = scope) =>
    importHealthieVisit(tenant, actor, org, ctx, patient, [p], visit, now);
  const history = async () => {
    const result = await run(a, (c) =>
      c.query(
        `SELECT resource_type,source_revision FROM app.ehr_source_revisions
         ORDER BY resource_type,source_revision`,
      ),
    );
    return result.rows;
  };

  const [one, two] = await Promise.all([perform(), perform()]);
  assert.equal(one.kind, "IMPORTED");
  assert.equal(two.kind, "IMPORTED");
  assert.equal(one.appointmentId, two.appointmentId);
  assert.equal(one.patientId, two.patientId);
  assert.equal(one.policyId, two.policyId);
  assert.equal(
    Number(one.createdAppointment) + Number(two.createdAppointment),
    1,
  );
  assert.equal((await history()).length, 2);

  const newer = "2026-12-01T12:00:00.123456790Z";
  const unchanged = await perform(
    { ...policy, sourceUpdatedAt: newer },
    { ...appointment, sourceUpdatedAt: newer },
  );
  assert.equal(unchanged.kind, "IMPORTED");
  assert.equal(unchanged.appointmentId, one.appointmentId);
  assert.equal(unchanged.createdAppointment, false);
  assert.equal((await history()).length, 4);

  assert.deepEqual(await perform(), {
    kind: "REVIEW",
    reason: "SOURCE_REVISION_REJECTED",
  });
  const later = "2026-12-01T12:00:00.123456791Z";
  assert.deepEqual(
    await perform(
      { ...policy, sourceUpdatedAt: later, memberId: "CHANGED" },
      { ...appointment, sourceUpdatedAt: later },
    ),
    { kind: "REVIEW", reason: "CLINICAL_CONFLICT" },
  );
  assert.equal((await history()).length, 4);
  await assert.rejects(
    perform(policy, appointment, b),
    (error) => error.getStatus() === 404,
  );
  assert.equal(
    (await run(b, (c) => c.query("SELECT * FROM app.ehr_source_revisions")))
      .rowCount,
    0,
  );
  assert.equal(
    (await db.query("SELECT * FROM app.ehr_source_revisions")).rowCount,
    0,
  );
  await assert.rejects(
    run(a, (c) => c.query("DELETE FROM app.ehr_source_revisions")),
    { code: "42501" },
  );
  const clinical = await admin.query(
    "SELECT member_id FROM app.insurance_policies WHERE id = $1",
    [one.policyId],
  );
  assert.deepEqual(clinical.rows, [{ member_id: policy.memberId }]);

  // Automatic queue is atomic and opt-in, with an actor-independent replay key.
  await admin.query(
    "INSERT INTO app.clinic_locations (organization_id,id,name,is_default) VALUES ($1,$1,'Main location',true)",
    [a],
  );
  const verifications = new VerificationsService(tenant);
  const queue = (org, ctx, visit) =>
    importHealthieVisit(
      tenant,
      actor,
      org,
      ctx,
      patient,
      [{ ...policy, sourceUpdatedAt: newer }],
      visit,
      now,
      verifications,
    );
  const another = {
    ...appointment,
    externalId: "501",
    sourceUpdatedAt: newer,
  };
  const [queued, replay] = await Promise.all([
    queue(a, scope, another),
    queue(a, scope, another),
  ]);
  assert.equal(queued.kind, "IMPORTED");
  assert.equal(replay.kind, "IMPORTED");
  assert.equal(queued.verification.id, replay.verification.id);
  assert.equal(queued.verification.executionState, "QUEUED");
  const checks = await admin.query(
    `SELECT v.id, i.snapshot->'policy'->>'payerId' AS payer
     FROM app.verifications v JOIN app.verification_inputs i
       ON i.organization_id = v.organization_id AND i.verification_id = v.id
     WHERE v.organization_id = $1 AND v.appointment_id = $2`,
    [a, queued.appointmentId],
  );
  assert.deepEqual(checks.rows, [
    { id: queued.verification.id, payer: "MOCK" },
  ]);
  const audit = await admin.query(
    "SELECT id FROM app.audit_events WHERE organization_id = $1 AND action = 'VERIFICATION_QUEUED'",
    [a],
  );
  assert.equal(audit.rowCount, 1);

  // Clinic B deliberately has no default location. Submission failure must
  // roll back its clinical import, source observations and audit events.
  const otherScope = await readHealthieConnectionScope(
    tenant,
    actor,
    b,
    second,
  );
  await assert.rejects(
    queue(b, otherScope, another),
    (error) => error.getStatus() === 404,
  );
  for (const table of [
    "ehr_resource_links",
    "ehr_source_revisions",
    "appointments",
    "patients",
    "insurance_policies",
    "verifications",
  ]) {
    assert.equal(
      (await admin.query("SELECT id FROM app.organizations WHERE id = $1", [b]))
        .rowCount,
      1,
    );
    assert.equal(
      (
        await run(b, (c) =>
          c.query(
            "SELECT organization_id FROM app." +
              table +
              " WHERE organization_id = $1",
            [b],
          ),
        )
      ).rowCount,
      0,
    );
  }

  // One complete scoped read feeds the same atomic import + queue path.
  const syncEnv = {
    NODE_ENV: "development",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_ORGANIZATION_ID: external,
    HEALTHIE_SYNTHETIC_PATIENT_ID: patient.externalId,
  };
  const syncInput = {
    connectionId: first,
    start: "2026-12-05T00:00:00Z",
    end: "2026-12-19T00:00:00Z",
  };
  const resolveCredential = async (org, ref) => {
    assert.equal(org, a);
    assert.equal(ref, credential);
    return { apiKey: "synthetic" };
  };
  const visit = { ...another, externalId: "502" };
  const readPatient = async () => ({
    kind: "READ",
    patient,
    policies: [{ ...policy, sourceUpdatedAt: newer }],
  });
  const sources = {
    patient: readPatient,
    appointments: async () => ({
      kind: "PAGE",
      appointments: [
        visit,
        { ...visit, externalId: "503", externalTypeId: "unmapped" },
      ],
      nextCursor: null,
    }),
  };
  const sync = (env, readers, resolver = resolveCredential) =>
    syncHealthieSandbox(
      tenant,
      actor,
      a,
      syncInput,
      env,
      resolver,
      verifications,
      now,
      readers,
    );
  assert.deepEqual(
    await sync(
      { ...syncEnv, HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "wrong" },
      sources,
      async () => assert.fail("Unapproved fixture resolved a credential"),
    ),
    { kind: "REVIEW", reason: "FIXTURE_NOT_APPROVED" },
  );
  const before = (await history()).length;
  assert.deepEqual(
    await sync(syncEnv, {
      patient: readPatient,
      appointments: async (_config, input) =>
        input.after === null
          ? { kind: "PAGE", appointments: [visit], nextCursor: "next" }
          : { kind: "REVIEW", reason: "RATE_LIMITED" },
    }),
    { kind: "REVIEW", reason: "RATE_LIMITED" },
  );
  assert.equal((await history()).length, before);
  assert.deepEqual(await sync(syncEnv, sources), {
    kind: "COMPLETE",
    total: 2,
    imported: 1,
    created: 1,
    review: 1,
  });
  assert.deepEqual(await sync(syncEnv, sources), {
    kind: "COMPLETE",
    total: 2,
    imported: 1,
    created: 0,
    review: 1,
  });
  const syncAudit = await admin.query(
    "SELECT id FROM app.audit_events WHERE organization_id = $1 AND action = 'VERIFICATION_QUEUED'",
    [a],
  );
  assert.equal(syncAudit.rowCount, 2);

  // The Stedi path is opt-in and requires the exact published synthetic
  // identity. This test queues offline; no network transport is involved.
  await run(a, (c) =>
    c.query(
      `INSERT INTO app.ehr_payer_mappings
        (organization_id,connection_id,external_plan_id,external_payer_id,
         eligibility_provider,eligibility_payer_id,payer_name)
       VALUES ($1,$2,'plan-stedi','payer-stedi','stedi','87726','Synthetic UHC')`,
      [a, first],
    ),
  );
  const stediPatient = {
    ...patient,
    externalId: "201",
    firstName: "Jane",
    lastName: "Doe",
    dateOfBirth: "1971-01-01",
  };
  const stediPolicy = {
    ...policy,
    externalId: "301",
    externalPatientId: "201",
    externalPlanId: "plan-stedi",
    sourcePayerId: "payer-stedi",
    memberId: "UHC123456",
    subscriberFirstName: "Jane",
    subscriberLastName: "Doe",
    subscriberDateOfBirth: "1971-01-01",
  };
  const stediVisit = {
    ...appointment,
    externalId: "504",
    externalPatientId: "201",
  };
  const stediImport = (allowed, p = stediPolicy) =>
    importHealthieVisit(
      tenant,
      actor,
      a,
      scope,
      stediPatient,
      [p],
      stediVisit,
      now,
      verifications,
      allowed,
    );
  assert.deepEqual(await stediImport(false), {
    kind: "REVIEW",
    reason: "ELIGIBILITY_PROVIDER_UNSUPPORTED",
  });
  assert.deepEqual(
    await stediImport(true, { ...stediPolicy, memberId: "unapproved" }),
    { kind: "REVIEW", reason: "ELIGIBILITY_PROVIDER_UNSUPPORTED" },
  );
  // Wrong clinic NPI must roll back the whole visit and its source history.
  const historyBefore = (await history()).length;
  assert.deepEqual(await stediImport(true), {
    kind: "REVIEW",
    reason: "CLINICAL_CONFLICT",
  });
  assert.equal((await history()).length, historyBefore);
  await admin.query(
    "UPDATE app.organizations SET npi = '1999999984' WHERE id = $1",
    [a],
  );
  const [stediQueued, stediReplay] = await Promise.all([
    stediImport(true),
    stediImport(true),
  ]);
  assert.equal(stediQueued.kind, "IMPORTED");
  assert.equal(stediReplay.kind, "IMPORTED");
  assert.equal(stediQueued.verification.id, stediReplay.verification.id);
  const stediChecks = await admin.query(
    `SELECT i.snapshot->'policy'->>'payerId' AS payer
     FROM app.verification_inputs i
     WHERE i.organization_id = $1 AND i.verification_id = $2`,
    [a, stediQueued.verification.id],
  );
  assert.deepEqual(stediChecks.rows, [{ payer: "87726" }]);

  // Exercise the actual sync command with a scoped synthetic read, not
  // just the internal importer. Provider transport is injected and offline.
  const stediEnv = {
    ...syncEnv,
    HEALTHIE_SYNTHETIC_PATIENT_ID: stediPatient.externalId,
    HEALTHIE_LOCAL_HTTP_ENABLED: "true",
    HEALTHIE_LOCAL_SYNC_ENABLED: "true",
    HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "true",
    COVERAGE_PROVIDER: "stedi-sandbox",
    STEDI_SANDBOX_CONFIRMED: "true",
  };
  const nextVisit = { ...stediVisit, externalId: "505" };
  const stediReaders = {
    patient: async () => ({
      kind: "READ",
      patient: stediPatient,
      policies: [stediPolicy],
    }),
    appointments: async () => ({
      kind: "PAGE",
      appointments: [nextVisit],
      nextCursor: null,
    }),
  };
  assert.deepEqual(
    await sync(
      { ...stediEnv, HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "false" },
      stediReaders,
    ),
    { kind: "COMPLETE", total: 1, imported: 0, created: 0, review: 1 },
  );
  assert.deepEqual(await sync(stediEnv, stediReaders), {
    kind: "COMPLETE",
    total: 1,
    imported: 1,
    created: 1,
    review: 0,
  });
  assert.deepEqual(await sync(stediEnv, stediReaders), {
    kind: "COMPLETE",
    total: 1,
    imported: 1,
    created: 0,
    review: 0,
  });
  // The same approved Healthie fixture may be mapped to the mock payer
  // without changing its source member ID or dispatching to Stedi.
  const mockPatient = { ...stediPatient, externalId: "202" };
  const mockPolicy = {
    ...stediPolicy,
    externalId: "302",
    externalPatientId: mockPatient.externalId,
    externalPlanId: "plan-1",
    sourcePayerId: "payer-1",
  };
  const mockVisit = {
    ...stediVisit,
    externalId: "506",
    externalPatientId: mockPatient.externalId,
  };
  const mockImport = (p = mockPolicy) =>
    importHealthieVisit(
      tenant,
      actor,
      a,
      scope,
      mockPatient,
      [p],
      mockVisit,
      now,
      verifications,
      false,
    );
  assert.deepEqual(
    await mockImport({ ...mockPolicy, memberId: "unapproved" }),
    { kind: "REVIEW", reason: "CLINICAL_CONFLICT" },
  );
  const [mockQueued, mockReplay] = await Promise.all([
    mockImport(),
    mockImport(),
  ]);
  assert.equal(mockQueued.kind, "IMPORTED");
  assert.equal(mockReplay.kind, "IMPORTED");
  assert.equal(mockQueued.verification.id, mockReplay.verification.id);
  const mockChecks = await admin.query(
    `SELECT snapshot FROM app.verification_inputs
     WHERE organization_id = $1 AND verification_id = $2`,
    [a, mockQueued.verification.id],
  );
  assert.equal(mockChecks.rowCount, 1);
  const snapshot = mockChecks.rows[0].snapshot;
  assert.equal(snapshot.policy.payerId, "MOCK");
  assert.equal(snapshot.policy.memberId, "UHC123456");
  const {
    MockCoverageProvider,
  } = require("../dist/worker/mock-coverage-provider");
  const evidence = await new MockCoverageProvider().verify({
    verificationId: mockQueued.verification.id,
    snapshot,
    signal: new AbortController().signal,
  });
  assert.equal(evidence.kind, "EVIDENCE");
  assert.equal(evidence.evidence.provider, "MOCK");
  assert.equal(evidence.evidence.coverage, "ACTIVE");
});
