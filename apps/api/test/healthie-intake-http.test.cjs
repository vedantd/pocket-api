const { test } = require("node:test");
const assert = require("node:assert/strict");
require("reflect-metadata");
const { validate } = require("class-validator");
const {
  IntakeBookDto,
  IntakePrepareDto,
  IntakeSummaryDto,
  IntakeWindowDto,
} = require("../dist/ehr/providers/healthie/healthie-intake.dto");
const {
  HealthieIntakeService,
} = require("../dist/ehr/providers/healthie/healthie-intake.service");

const organization = "00000000-0000-4000-8000-000000000001";
const reference = "00000000-0000-4000-8000-000000000002";
const connection = "00000000-0000-4000-8000-000000000003";
const appointmentId = "00000000-0000-4000-8000-000000000004";
const verificationId = "00000000-0000-4000-8000-000000000005";
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_API_KEY: "synthetic-key",
  HEALTHIE_LOCAL_ORGANIZATION_ID: organization,
  HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: reference,
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "demo-org",
  HEALTHIE_INTAKE_WRITE_ENABLED: "true",
  HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  COVERAGE_PROVIDER: "mock",
};
const booking = {
  appointmentId,
  verificationId,
  revision: 1,
  startsAt: "2027-01-01T15:00:00.000Z",
  durationMinutes: 45,
  confirmedByStaff: true,
};

async function errors(type, input) {
  return validate(Object.assign(new type(), input), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

test("booking requires explicit staff confirmation and local identifiers", async () => {
  assert.equal((await errors(IntakeBookDto, booking)).length, 0);
  for (const patch of [
    { confirmedByStaff: false },
    { verificationId: "unknown" },
    { durationMinutes: 0 },
    { revision: 0 },
    { externalPatientId: "not-allowed" },
    { apiKey: "not-allowed" },
  ]) {
    assert.ok((await errors(IntakeBookDto, { ...booking, ...patch })).length);
  }
  assert.ok(
    (await errors(IntakePrepareDto, { appointmentId, planId: "external" }))
      .length,
  );
  assert.ok(
    (await errors(IntakeSummaryDto, { verificationId, text: "fabricated" }))
      .length,
  );
  assert.ok(
    (await errors(IntakeWindowDto, { start: "tomorrow", end: "next week" }))
      .length,
  );
});

test("disabled or unbound configuration fails without provider or database I/O", async () => {
  const tenant = { run: async () => assert.fail("unexpected database call") };
  for (const patch of [
    { HEALTHIE_INTAKE_WRITE_ENABLED: "false" },
    { HEALTHIE_LOCAL_CREDENTIAL_REFERENCE: "invalid" },
    { COVERAGE_PROVIDER: "stedi" },
  ]) {
    const service = new HealthieIntakeService(tenant, { ...env, ...patch });
    await assert.rejects(
      service.prepare("actor", organization, appointmentId),
      (error) => error.getStatus() === 409,
    );
  }
});

test("booking refuses pending, stale or mismatched verification", async () => {
  for (const patch of [
    { execution_state: "QUEUED" },
    { context_current: false },
    { verification_id: reference },
    { appointment_revision: 2 },
  ]) {
    const tenant = {
      run: async (_actor, org, _permission, fn) => {
        assert.equal(org, organization);
        return fn({
          query: async (sql) => {
            if (sql.includes("FROM app.ehr_connection_configurations")) {
              return {
                rows: [
                  {
                    connection_id: connection,
                    external_organization_id: "demo-org",
                    credential_reference: reference,
                  },
                ],
              };
            }
            assert.match(sql, /FROM app.appointments a/);
            return {
              rows: [
                {
                  patient_state: "CONFIRMED",
                  policy_state: "CONFIRMED",
                  booking_state: null,
                  summary_state: null,
                  verification_id: verificationId,
                  execution_state: "COMPLETED",
                  coverage_state: "ACTIVE",
                  context_current: true,
                  appointment_revision: 1,
                  duration_minutes: 45,
                  scheduled_at: new Date(booking.startsAt),
                  ...patch,
                },
              ],
            };
          },
        });
      },
    };
    const service = new HealthieIntakeService(tenant, env);
    await assert.rejects(
      service.book("actor", organization, booking),
      (error) => error.getStatus() === 409,
    );
  }
});
