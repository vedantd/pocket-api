const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const { Database } = require("../dist/database/database");
const { migrate } = require("../dist/database/migrate");
const { TenantDatabase } = require("../dist/database/tenant-database");
const {
  HealthieIntakePatientStore,
} = require("../dist/ehr/providers/healthie/healthie-intake-patient-store");

const {
  HealthieIntakePolicyStore,
} = require("../dist/ehr/providers/healthie/healthie-intake-policy-store");

const {
  HealthieIntakeBookingStore,
} = require("../dist/ehr/providers/healthie/healthie-intake-booking-store");

const {
  VerificationsService,
} = require("../dist/verifications/verifications.service");

const {
  HealthieIntakeSummaryStore,
} = require("../dist/ehr/providers/healthie/healthie-intake-summary-store");

const {
  captureHealthieIntake,
} = require("../dist/ehr/providers/healthie/healthie-intake-capture");

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required");

test("patient write is reserved once and reconciled across restarts", async (t) => {
  await migrate(url, resolve(__dirname, "../migrations"));
  const admin = new Database(url);
  const role = "intake_" + randomUUID().replaceAll("-", "");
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
  const outsider = randomUUID();
  const org = randomUUID();
  const other = randomUUID();
  const scope = {
    connectionId: randomUUID(),
    externalOrganizationId: randomUUID(),
    credentialReference: randomUUID(),
  };
  await admin.query(
    `INSERT INTO app.users (id,email,password_hash,email_verified_at)
     VALUES ($1,$2,'synthetic',now()),($3,$4,'synthetic',now())`,
    [
      actor,
      actor + "@example.invalid",
      outsider,
      outsider + "@example.invalid",
    ],
  );
  await admin.query(
    `INSERT INTO app.organizations (id,name,npi,created_by)
     VALUES ($1,'Intake A','1234567893',$3),($2,'Intake B','1234567893',$4)`,
    [org, other, actor, outsider],
  );
  await admin.query(
    `INSERT INTO app.organization_memberships (organization_id,user_id,role)
     VALUES ($1,$3,'owner'),($2,$4,'owner')`,
    [org, other, actor, outsider],
  );
  await admin.query(
    `INSERT INTO app.ehr_connections (organization_id,id,source_key)
     VALUES ($1,$2,'healthie')`,
    [org, scope.connectionId],
  );
  await admin.query(
    `INSERT INTO app.ehr_connection_configurations
     (organization_id,connection_id,provider,environment,
      external_organization_id,credential_reference)
     VALUES ($1,$2,'healthie','sandbox',$3,$4)`,
    [
      org,
      scope.connectionId,
      scope.externalOrganizationId,
      scope.credentialReference,
    ],
  );

  const tenant = new TenantDatabase(db);
  const captureInput = {
    requestId: randomUUID(),
    firstName: "Robin",
    dateOfBirth: "1991-01-01",
    memberId: "TEST-ACTIVE",
    startsAt: new Date(Date.now() + 86400000).toISOString(),
    durationMinutes: 45,
  };
  const capture = (input = captureInput, who = actor) =>
    captureHealthieIntake(tenant, who, org, scope, input);
  const captured = await Promise.all([capture(), capture()]);
  assert.deepEqual(captured[0], captured[1]);
  assert.equal(captured[0].durationMinutes, 45);
  await assert.rejects(
    capture({ ...captureInput, durationMinutes: 30 }),
    (error) => error.getStatus() === 409,
  );
  await assert.rejects(
    capture({ ...captureInput, requestId: randomUUID() }),
    (error) => error.getStatus() === 409,
  );
  await assert.rejects(
    capture(captureInput, outsider),
    (error) => error.getStatus() === 403,
  );
  assert.equal(
    (
      await admin.query(
        "SELECT appointment_id FROM app.ehr_intake_captures WHERE organization_id = $1",
        [org],
      )
    ).rowCount,
    1,
  );

  const store = new HealthieIntakePatientStore(tenant);
  const patient = async () => {
    const id = randomUUID();
    await admin.query(
      `INSERT INTO app.patients
       (organization_id,id,first_name,last_name,date_of_birth)
       VALUES ($1,$2,'Avery','Demo','1990-01-01')`,
      [org, id],
    );
    return id;
  };

  const patientId = await patient();
  const reserve = () => store.reserve(actor, org, scope, patientId);
  const results = await Promise.all([reserve(), reserve()]);
  const dispatch = results.find((r) => r.kind === "DISPATCH");
  const replay = results.find((r) => r.kind === "RECONCILE");
  assert.ok(dispatch);
  assert.ok(replay);
  assert.deepEqual(replay.input, dispatch.input);
  assert.equal(dispatch.input.firstName, "Avery");

  const operationId = dispatch.input.operationId;
  // A new store has no in-memory knowledge of the initial reservation.
  const restarted = new HealthieIntakePatientStore(new TenantDatabase(db));
  await restarted.markReview(actor, org, scope, operationId);
  assert.deepEqual(
    await restarted.reserve(actor, org, scope, patientId),
    replay,
  );
  assert.equal(
    await restarted.confirm(actor, org, scope, operationId, "patient-1"),
    true,
  );
  assert.equal(
    await restarted.confirm(actor, org, scope, operationId, "patient-2"),
    false,
  );
  await restarted.markReview(actor, org, scope, operationId);
  assert.deepEqual(await reserve(), {
    kind: "LINKED",
    externalPatientId: "patient-1",
  });

  await assert.rejects(
    store.reserve(outsider, org, scope, patientId),
    (error) => error.getStatus() === 403,
  );
  await assert.rejects(
    store.reserve(outsider, other, scope, patientId),
    (error) => error.getStatus() === 404,
  );
  assert.equal(
    (
      await db.query(
        "SELECT operation_id FROM app.ehr_intake_patient_dispatches",
      )
    ).rowCount,
    0,
  );

  const changed = await patient();
  const pending = await store.reserve(actor, org, scope, changed);
  assert.equal(pending.kind, "DISPATCH");
  await admin.query(
    "UPDATE app.patients SET revision = revision + 1 WHERE organization_id = $1 AND id = $2",
    [org, changed],
  );
  assert.equal(
    await store.confirm(
      actor,
      org,
      scope,
      pending.input.operationId,
      "patient-3",
    ),
    false,
  );
  assert.equal(
    (await store.reserve(actor, org, scope, changed)).kind,
    "RECONCILE",
  );

  const competing = await patient();
  const competingDispatch = await store.reserve(actor, org, scope, competing);
  assert.equal(competingDispatch.kind, "DISPATCH");
  assert.equal(
    await store.confirm(
      actor,
      org,
      scope,
      competingDispatch.input.operationId,
      "patient-1",
    ),
    false,
  );
  assert.equal(
    (await store.reserve(actor, org, scope, competing)).kind,
    "RECONCILE",
  );

  // The next stage can only use a confirmed outbound patient link and an
  // approved tenant-specific payer mapping.
  const policyStore = new HealthieIntakePolicyStore(tenant);
  const policyId = randomUUID();
  await admin.query(
    `INSERT INTO app.insurance_policies
       (organization_id,id,patient_id,payer_id,payer_name,member_id,
        relationship,priority)
     VALUES ($1,$2,$3,'MOCK','Synthetic','TEST-ACTIVE','self',1)`,
    [org, policyId, patientId],
  );
  const reservePolicy = () =>
    policyStore.reserve(actor, org, scope, patientId, policyId, "plan-1");
  await assert.rejects(reservePolicy(), (error) => error.getStatus() === 409);
  await admin.query(
    `INSERT INTO app.ehr_payer_mappings
       (organization_id,connection_id,external_plan_id,external_payer_id,
        eligibility_provider,eligibility_payer_id,payer_name)
     VALUES ($1,$2,'plan-1','payer-1','mock','MOCK','Synthetic')`,
    [org, scope.connectionId],
  );
  const policyReservations = await Promise.all([
    reservePolicy(),
    reservePolicy(),
  ]);
  const policyDispatch = policyReservations.find((r) => r.kind === "DISPATCH");
  const policyReplay = policyReservations.find((r) => r.kind === "RECONCILE");
  assert.ok(policyDispatch);
  assert.ok(policyReplay);
  assert.equal(policyDispatch.operationId, policyReplay.operationId);
  assert.deepEqual(policyDispatch.input, {
    patient: dispatch.input,
    externalPatientId: "patient-1",
    externalPlanId: "plan-1",
    memberId: "TEST-ACTIVE",
  });
  const resumed = new HealthieIntakePolicyStore(new TenantDatabase(db));
  await resumed.markReview(actor, org, scope, policyDispatch.operationId);
  assert.deepEqual(await reservePolicy(), policyReplay);
  assert.equal(
    await resumed.confirm(
      actor,
      org,
      scope,
      policyDispatch.operationId,
      "policy-1",
    ),
    true,
  );
  assert.deepEqual(await reservePolicy(), {
    kind: "LINKED",
    externalPolicyId: "policy-1",
  });
  await assert.rejects(
    policyStore.reserve(outsider, org, scope, patientId, policyId, "plan-1"),
    (error) => error.getStatus() === 403,
  );
  assert.equal(
    (
      await db.query(
        "SELECT operation_id FROM app.ehr_intake_policy_dispatches",
      )
    ).rowCount,
    0,
  );
  const bookingStore = new HealthieIntakeBookingStore(tenant);
  const appointmentId = randomUUID();
  const startsAt = new Date(
    Math.ceil((Date.now() + 86400000) / 60000) * 60000,
  ).toISOString();
  await admin.query(
    `INSERT INTO app.appointments
       (organization_id,id,patient_id,policy_id,scheduled_at,time_zone,
        service_date,service_type)
     VALUES ($1,$2,$3,$4,$5::timestamptz,'America/New_York',
        ($5::timestamptz AT TIME ZONE 'America/New_York')::date,'PT')`,
    [org, appointmentId, patientId, policyId, startsAt],
  );
  // Intake coverage is queued before any outbound appointment booking.
  await admin.query(
    `INSERT INTO app.clinic_locations (organization_id,id,name,is_default)
     VALUES ($1,$1,'Main location',true) ON CONFLICT DO NOTHING`,
    [org],
  );
  const verification = new VerificationsService(tenant);
  const submit = (who = actor, connection = scope.connectionId) =>
    tenant.run(who, org, "eligibility:submit", (client) =>
      verification.submitHealthieIntakeCoverageInTransaction(
        client,
        who,
        org,
        connection,
        appointmentId,
      ),
    );
  await assert.rejects(submit(outsider), (error) => error.getStatus() === 403);
  await assert.rejects(
    submit(actor, randomUUID()),
    (error) => error.getStatus() === 409,
  );
  const checks = await Promise.all([submit(), submit()]);
  assert.equal(checks[0].id, checks[1].id);
  assert.equal(checks[0].executionState, "QUEUED");
  assert.equal(checks[0].coverageState, "UNKNOWN");
  assert.equal(
    (
      await admin.query(
        `SELECT id FROM app.verifications
         WHERE organization_id = $1 AND appointment_id = $2`,
        [org, appointmentId],
      )
    ).rowCount,
    1,
  );
  const verificationId = checks[0].id;
  const reserveBooking = (
    revision = 1,
    duration = 45,
    who = actor,
    approvedVerification = verificationId,
  ) =>
    bookingStore.reserve(
      who,
      org,
      scope,
      appointmentId,
      "type-1",
      startsAt,
      duration,
      revision,
      approvedVerification,
    );
  await assert.rejects(reserveBooking(), (error) => error.getStatus() === 409);
  await admin.query(
    `INSERT INTO app.ehr_service_mappings
       (organization_id,connection_id,external_type_id,service_type,time_zone)
     VALUES ($1,$2,'type-1','PT','America/New_York')`,
    [org, scope.connectionId],
  );
  await assert.rejects(reserveBooking(2), (error) => error.getStatus() === 409);
  await assert.rejects(reserveBooking(), (error) => error.getStatus() === 409);
  const summaryStore = new HealthieIntakeSummaryStore(tenant);
  const reserveSummary = (who = actor) =>
    summaryStore.reserve(who, org, scope, verificationId, "type-1");
  await assert.rejects(reserveSummary(), (error) => error.getStatus() === 409);
  // Complete the synthetic verification fixture directly as the test
  // administrator. The worker lifecycle is covered by its own tests.
  await admin.transaction(async (client) => {
    await client.query(
      `UPDATE app.verifications SET execution_state = 'COMPLETED',
         coverage_state = 'ACTIVE', finished_at = clock_timestamp(),
         dispatch_started_at = clock_timestamp(), attempt_count = 1
       WHERE organization_id = $1 AND id = $2`,
      [org, verificationId],
    );
    await client.query(
      `INSERT INTO app.verification_coverage_evidence
         (organization_id,verification_id,provider)
       VALUES ($1,$2,'MOCK')`,
      [org, verificationId],
    );
  });
  await assert.rejects(
    reserveBooking(1, 45, actor, randomUUID()),
    (error) => error.getStatus() === 409,
  );
  await assert.rejects(reserveSummary(), (error) => error.getStatus() === 409);
  const bookings = await Promise.all([reserveBooking(), reserveBooking()]);
  const booking = bookings.find((r) => r.kind === "DISPATCH");
  const bookingReplay = bookings.find((r) => r.kind === "RECONCILE");
  assert.ok(booking);
  assert.ok(bookingReplay);
  assert.deepEqual(booking.input, bookingReplay.input);
  assert.equal(booking.input.externalPolicyId, "policy-1");
  assert.equal(booking.input.startsAt, startsAt);
  await assert.rejects(
    reserveBooking(1, 30),
    (error) => error.getStatus() === 409,
  );
  await assert.rejects(
    reserveBooking(1, 45, outsider),
    (error) => error.getStatus() === 403,
  );
  const bookingRestarted = new HealthieIntakeBookingStore(
    new TenantDatabase(db),
  );
  await bookingRestarted.markReview(
    actor,
    org,
    scope,
    booking.input.operationId,
  );
  assert.deepEqual(await reserveBooking(), bookingReplay);
  assert.equal(
    await bookingRestarted.confirm(
      actor,
      org,
      scope,
      booking.input.operationId,
      "appointment-1",
    ),
    true,
  );
  assert.deepEqual(await reserveBooking(), {
    kind: "LINKED",
    externalAppointmentId: "appointment-1",
  });
  assert.equal(
    await bookingRestarted.confirm(
      actor,
      org,
      scope,
      booking.input.operationId,
      "appointment-2",
    ),
    false,
  );
  assert.equal(
    (
      await db.query(
        "SELECT operation_id FROM app.ehr_intake_booking_dispatches",
      )
    ).rowCount,
    0,
  );
  await assert.rejects(
    reserveSummary(outsider),
    (error) => error.getStatus() === 403,
  );
  const summaries = await Promise.all([reserveSummary(), reserveSummary()]);
  const summary = summaries.find((r) => r.kind === "DISPATCH");
  const summaryReplay = summaries.find((r) => r.kind === "RECONCILE");
  assert.ok(summary);
  assert.ok(summaryReplay);
  assert.deepEqual(summary.input, summaryReplay.input);
  assert.deepEqual(summary.input.booking, booking.input);
  assert.equal(summary.input.verificationId, verificationId);
  assert.equal(summary.input.coverageState, "ACTIVE");
  assert.equal(summary.input.externalAppointmentId, "appointment-1");
  const summaryRestarted = new HealthieIntakeSummaryStore(
    new TenantDatabase(db),
  );
  await summaryRestarted.markReview(actor, org, scope, verificationId);
  assert.deepEqual(await reserveSummary(), summaryReplay);
  assert.equal(
    await summaryRestarted.confirm(
      actor,
      org,
      scope,
      verificationId,
      "type-1",
      "document-1",
    ),
    true,
  );
  assert.deepEqual(await reserveSummary(), {
    kind: "LINKED",
    externalDocumentId: "document-1",
  });
  assert.equal(
    await summaryRestarted.confirm(
      actor,
      org,
      scope,
      verificationId,
      "type-1",
      "document-2",
    ),
    false,
  );
  assert.equal(
    (
      await db.query(
        "SELECT verification_id FROM app.ehr_intake_summary_dispatches",
      )
    ).rowCount,
    0,
  );
  await admin.query(
    "UPDATE app.appointments SET revision = revision + 1 WHERE organization_id = $1 AND id = $2",
    [org, appointmentId],
  );
  await assert.rejects(reserveBooking(), (error) => error.getStatus() === 409);
  await assert.rejects(reserveBooking(2), (error) => error.getStatus() === 409);
  await assert.rejects(reserveSummary(), (error) => error.getStatus() === 409);
  await admin.query(
    "UPDATE app.insurance_policies SET enabled = false WHERE organization_id = $1 AND id = $2",
    [org, policyId],
  );
  await assert.rejects(reservePolicy(), (error) => error.getStatus() === 409);

  // Stedi intake uses the exact published UHC subscriber and mapped plan.
  // No provider network call is made by this database test.
  await admin.query(
    "UPDATE app.organizations SET npi = '1999999984' WHERE id = $1",
    [org],
  );
  const stediCaptured = await captureHealthieIntake(
    tenant,
    actor,
    org,
    scope,
    {
      requestId: randomUUID(),
      firstName: "Jane",
      dateOfBirth: "1971-01-01",
      memberId: "UHC123456",
      startsAt,
      durationMinutes: 45,
    },
    true,
  );
  const stediPatientId = stediCaptured.patientId;
  const stediPolicyId = stediCaptured.policyId;
  const stediAppointmentId = stediCaptured.appointmentId;
  await assert.rejects(
    store.reserve(actor, org, scope, stediPatientId),
    (error) => error.getStatus() === 409,
  );
  const stediPatientStore = new HealthieIntakePatientStore(tenant, true);
  const stediPatient = await stediPatientStore.reserve(
    actor,
    org,
    scope,
    stediPatientId,
  );
  assert.equal(stediPatient.kind, "DISPATCH");
  assert.equal(stediPatient.input.lastName, "Doe");
  assert.equal(
    await stediPatientStore.confirm(
      actor,
      org,
      scope,
      stediPatient.input.operationId,
      "stedi-patient",
    ),
    true,
  );
  await admin.query(
    `INSERT INTO app.ehr_payer_mappings
       (organization_id,connection_id,external_plan_id,external_payer_id,
        eligibility_provider,eligibility_payer_id,payer_name)
     VALUES ($1,$2,'stedi-plan','87726','stedi','87726','UnitedHealthcare')`,
    [org, scope.connectionId],
  );
  const stediPolicyStore = new HealthieIntakePolicyStore(tenant, true);
  const stediPolicy = await stediPolicyStore.reserve(
    actor,
    org,
    scope,
    stediPatientId,
    stediPolicyId,
    "stedi-plan",
  );
  assert.equal(stediPolicy.kind, "DISPATCH");
  assert.equal(stediPolicy.input.patient.lastName, "Doe");
  assert.equal(stediPolicy.input.memberId, "UHC123456");
  assert.equal(
    await stediPolicyStore.confirm(
      actor,
      org,
      scope,
      stediPolicy.operationId,
      "stedi-policy",
    ),
    true,
  );
  const queueStedi = (allowed) =>
    tenant.run(actor, org, "eligibility:submit", (client) =>
      new VerificationsService(
        tenant,
      ).submitHealthieIntakeCoverageInTransaction(
        client,
        actor,
        org,
        scope.connectionId,
        stediAppointmentId,
        allowed,
      ),
    );
  await assert.rejects(queueStedi(false), (error) => error.getStatus() === 409);
  const stediChecks = await Promise.all([queueStedi(true), queueStedi(true)]);
  assert.equal(stediChecks[0].id, stediChecks[1].id);
  assert.equal(stediChecks[0].executionState, "QUEUED");
  const snapshot = await admin.query(
    "SELECT snapshot FROM app.verification_inputs WHERE organization_id = $1 AND verification_id = $2",
    [org, stediChecks[0].id],
  );
  assert.equal(snapshot.rows[0].snapshot.patient.lastName, "Doe");
  assert.equal(snapshot.rows[0].snapshot.policy.payerId, "87726");

  const stediBookingStore = new HealthieIntakeBookingStore(tenant, true);
  const stediVerificationId = stediChecks[0].id;
  await assert.rejects(
    stediBookingStore.reserve(
      actor,
      org,
      scope,
      stediAppointmentId,
      "type-1",
      startsAt,
      45,
      1,
      stediVerificationId,
    ),
    (error) => error.getStatus() === 409,
  );
  const stediSummaryStore = new HealthieIntakeSummaryStore(tenant, true);
  await assert.rejects(
    stediSummaryStore.reserve(actor, org, scope, stediVerificationId, "type-1"),
    (error) => error.getStatus() === 409,
  );
  // Inject a completed synthetic evidence fixture; this is not a live payer call.
  await admin.transaction(async (client) => {
    await client.query(
      `UPDATE app.verifications SET execution_state = 'COMPLETED',
         coverage_state = 'ACTIVE', finished_at = clock_timestamp(),
         dispatch_started_at = clock_timestamp(), attempt_count = 1
       WHERE organization_id = $1 AND id = $2`,
      [org, stediVerificationId],
    );
    await client.query(
      `INSERT INTO app.verification_coverage_evidence
         (organization_id,verification_id,provider,provider_reference)
       VALUES ($1,$2,'STEDI','ec_00000000-0000-4000-8000-000000000001')`,
      [org, stediVerificationId],
    );
  });
  const stediBooking = await stediBookingStore.reserve(
    actor,
    org,
    scope,
    stediAppointmentId,
    "type-1",
    startsAt,
    45,
    1,
    stediVerificationId,
  );
  assert.equal(stediBooking.kind, "DISPATCH");
  assert.equal(stediBooking.input.policy.patient.lastName, "Doe");
  assert.equal(
    await stediBookingStore.confirm(
      actor,
      org,
      scope,
      stediBooking.input.operationId,
      "stedi-appointment",
    ),
    true,
  );
  const stediSummary = await stediSummaryStore.reserve(
    actor,
    org,
    scope,
    stediVerificationId,
    "type-1",
  );
  assert.equal(stediSummary.kind, "DISPATCH");
  assert.equal(stediSummary.input.provider, "STEDI");
  assert.equal(stediSummary.input.booking.policy.patient.lastName, "Doe");
  assert.equal(stediSummary.input.coverageState, "ACTIVE");
  assert.equal(
    await stediSummaryStore.confirm(
      actor,
      org,
      scope,
      stediVerificationId,
      "type-1",
      "stedi-document",
    ),
    true,
  );
});
