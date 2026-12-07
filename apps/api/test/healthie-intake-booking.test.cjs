const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  dispatchHealthieIntakeBookingOnce,
  dispatchHealthieIntakeSummaryOnce,
  reconcileHealthieIntakeSummary,
  reconcileHealthieIntakeBooking,
  listHealthieIntakeSlots,
} = require("../dist/ehr/providers/healthie/healthie.client.js");

const patient = {
  operationId: "12345678-1234-4123-8123-123456789abc",
  firstName: "Avery",
  dateOfBirth: "1990-01-01",
};
const policy = {
  patient,
  externalPatientId: "400",
  externalPlanId: "500",
  memberId: "TEST-ACTIVE",
};
const env = {
  NODE_ENV: "development",
  HEALTHIE_SANDBOX_CONFIRMED: "true",
  HEALTHIE_API_KEY: "synthetic-key",
  HEALTHIE_INTAKE_WRITE_ENABLED: "true",
  HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
  HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
  HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "100",
  HEALTHIE_DEMO_GROUP_ID: "200",
  HEALTHIE_DEMO_SEED_PROVIDER_ID: "300",
  HEALTHIE_DEMO_SEED_PLAN_A: "500",
  HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: "700",
};
const currentUser = { id: "300", organization_id: "100" };
const remotePatient = {
  id: "400",
  organization_id: "100",
  user_group_id: "200",
  record_identifier: "CC-INTAKE-" + patient.operationId,
  is_patient: true,
  active: true,
  skipped_email: true,
  first_name: patient.firstName,
  last_name: "Demo",
  dob: patient.dateOfBirth,
};
const remotePolicy = {
  id: "600",
  user_id: "400",
  num: "TEST-ACTIVE",
  group_num: null,
  holder_relationship: "Self",
  holder_first: "Avery",
  holder_last: "Demo",
  dob_to_use: "1990-01-01",
  priority_type: "primary",
  effective_start: null,
  effective_end: null,
  updated_at: null,
  insurance_plan_id: "500",
  insurance_plan: { id: "500", payer_id: "mock", payer_name: "Synthetic" },
};

const settings = {
  appointment_type_reminder_override: true,
  send_booking_notice: false,
  send_reminder_four_days_before: false,
  send_reminder_three_days_before: false,
  send_reminder_two_days_before: false,
  send_reminder_one_day_before: false,
  send_reminder_two_hours_before: false,
  send_reminder_one_hour_before: false,
  send_text_reminder_four_days_before: false,
  send_text_reminder_three_days_before: false,
  send_text_reminder_two_days_before: false,
  send_text_reminder_one_day_before: false,
  send_text_reminder_two_hours_before: false,
  send_text_reminder_one_hour_before: false,
  send_appointment_update_email: false,
  send_appointment_cancellation_email: false,
  send_embeddable_appt_creator_email: false,
  charge_for_occurred_appts: false,
  invoice_clients_without_payment_method: false,
  use_client_credit_system: false,
};
const startsAt = new Date(
  Math.ceil((Date.now() + 86400000) / 60000) * 60000,
).toISOString();
const end = new Date(Date.parse(startsAt) + 45 * 60000).toISOString();
const input = {
  operationId: "22345678-1234-4123-8123-123456789abc",
  policy,
  externalPolicyId: "600",
  startsAt,
  durationMinutes: 45,
};
const slot = {
  user_id: "300",
  date: startsAt,
  length: 45,
  appointment_id: null,
  is_fully_booked: false,
};

function harness({
  slots = [slot],
  mode = "success",
  initial = [],
  typePatch = {},
} = {}) {
  const appointments = [...initial];
  let writes = 0;
  const response = (data) => Response.json({ data });
  return {
    get writes() {
      return writes;
    },
    async transport(url, options) {
      assert.equal(url, "https://staging-api.gethealthie.com/graphql");
      const { query, variables } = JSON.parse(options.body);
      if (query.includes("ClearCheckSeedGroupDiscovery")) {
        return response({
          currentUser,
          userGroups: {
            nodes: [
              {
                id: "200",
                name: "ClearCheck Synthetic Demo",
                users_count: 1,
                onboarding_flow_id: null,
                recurring_forms_count: 0,
                user: currentUser,
              },
            ],
            page_info: { has_next_page: false },
          },
        });
      }
      if (query.includes("ClearCheckDemoTypeDetail")) {
        return response({
          currentUser: {
            ...currentUser,
            appointment_types: [
              {
                id: "700",
                name: "ClearCheck Synthetic PT",
                is_group: false,
                clients_can_book: false,
                insurance_billing_enabled: false,
                has_specific_appointment_settings: true,
                available_contact_types: ["In Person"],
                bookable_by_groups: false,
                bookable_without_group: false,
                bookable_groups: [],
                user_group_id: null,
                require_specific_providers: true,
                provider_appt_type_connections: [{ user_id: "300" }],
                form_requests_before_appointment: [],
                form_requests_after_appointment: [],
                form_requests_after_appointment_booking: [],
                appointment_setting: settings,
                ...typePatch,
              },
            ],
          },
        });
      }
      if (query.includes("ClearCheckIntakeRoster")) {
        return response({
          currentUser,
          users: {
            nodes: [remotePatient],
            page_info: { has_next_page: false, end_cursor: null },
          },
        });
      }
      if (query.includes("query ClearCheckConnection")) {
        return response({ currentUser });
      }
      if (query.includes("query ClearCheckPatientPolicies")) {
        return response({
          currentUser,
          user: { ...remotePatient, policies: [remotePolicy] },
        });
      }
      if (query.includes("ClearCheckIntakeBookingRead")) {
        return response({
          currentUser,
          user: { ...remotePatient, appointments },
        });
      }
      if (query.includes("ClearCheckIntakeAvailability")) {
        assert.equal(variables.provider, "300");
        assert.equal(variables.type, "700");
        return response({ currentUser, availableSlotsForRange: slots });
      }
      assert.match(query, /mutation ClearCheckCreateSeedVisit/);
      writes++;
      assert.equal(variables.input.enforce_availability, true);
      assert.equal(variables.input.suppress_webhook_notifications, true);
      assert.equal(variables.input.insurance_billing_enabled, false);
      assert.equal(variables.input.datetime, startsAt);
      assert.equal(variables.input.user_id, "400");
      if (mode === "unconfirmed") throw new Error("timeout");
      const appointment = {
        id: "800",
        organization_id: "100",
        user_id: 400,
        other_party_id: 300,
        appointment_type_id: 700,
        date: startsAt,
        length: 45,
        notes: variables.input.notes,
        deleted_at: null,
        is_group: false,
        pm_status: null,
      };
      appointments.push(appointment);
      if (mode === "lost-response") throw new Error("timeout");
      return response({ createAppointment: { appointment, messages: [] } });
    },
  };
}

test("availability lists only independently bookable slots", async () => {
  const h = harness({
    slots: [slot, { ...slot, is_fully_booked: true }],
  });
  assert.deepEqual(
    await listHealthieIntakeSlots(env, startsAt, end, h.transport),
    { kind: "SLOTS", slots: [{ startsAt, durationMinutes: 45 }] },
  );
  assert.equal(h.writes, 0);
});

test("explicit empty group assignment allows staff-only booking", async () => {
  const h = harness({ typePatch: { user_group_id: "" } });
  assert.deepEqual(
    await dispatchHealthieIntakeBookingOnce(env, input, h.transport),
    { kind: "CONFIRMED", externalAppointmentId: "800" },
  );
  assert.equal(h.writes, 1);
});

test("confirmed booking is read back and replay never writes", async () => {
  const h = harness();
  const expected = { kind: "CONFIRMED", externalAppointmentId: "800" };
  assert.deepEqual(
    await dispatchHealthieIntakeBookingOnce(env, input, h.transport),
    expected,
  );
  assert.deepEqual(
    await reconcileHealthieIntakeBooking(env, input, h.transport),
    expected,
  );
  assert.equal(h.writes, 1);
});

test("ambiguous committed booking is reconciled without another mutation", async () => {
  const h = harness({ mode: "lost-response" });
  assert.equal(
    (await dispatchHealthieIntakeBookingOnce(env, input, h.transport)).kind,
    "CONFIRMED",
  );
  assert.equal(h.writes, 1);
});

test("unavailable or unsafe appointment type refuses mutation", async () => {
  for (const [options, reason] of [
    [{ slots: [] }, "SLOT_UNAVAILABLE"],
    [{ typePatch: { is_group: true } }, "SCOPE_UNCONFIRMED"],
    [{ typePatch: { clients_can_book: true } }, "SCOPE_UNCONFIRMED"],
    [{ typePatch: { user_group_id: "other" } }, "SCOPE_UNCONFIRMED"],
    [{ typePatch: { user_group_id: undefined } }, "SCOPE_UNCONFIRMED"],
    [{ typePatch: { user_group_id: "0" } }, "SCOPE_UNCONFIRMED"],
    [{ typePatch: { require_specific_providers: false } }, "SCOPE_UNCONFIRMED"],
    [
      { typePatch: { provider_appt_type_connections: [{ user_id: "other" }] } },
      "SCOPE_UNCONFIRMED",
    ],
  ]) {
    const h = harness(options);
    assert.deepEqual(
      await dispatchHealthieIntakeBookingOnce(env, input, h.transport),
      { kind: "REVIEW", reason },
    );
    assert.equal(h.writes, 0);
  }
});

test("ambiguous unconfirmed booking remains review-only", async () => {
  const h = harness({ mode: "unconfirmed" });
  const expected = { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" };
  assert.deepEqual(
    await dispatchHealthieIntakeBookingOnce(env, input, h.transport),
    expected,
  );
  assert.deepEqual(
    await reconcileHealthieIntakeBooking(env, input, h.transport),
    expected,
  );
  assert.equal(h.writes, 1);
});

test("conflicting existing appointment prevents creation", async () => {
  const h = harness({ initial: [{ id: "other" }] });
  assert.deepEqual(
    await dispatchHealthieIntakeBookingOnce(env, input, h.transport),
    { kind: "REVIEW", reason: "APPOINTMENT_CONFLICT" },
  );
  assert.equal(h.writes, 0);
});

const summaryEnv = {
  ...env,
  COVERAGE_PROVIDER: "mock",
  HEALTHIE_INTAKE_SUMMARY_ENABLED: "true",
};
const summaryInput = {
  booking: input,
  externalAppointmentId: "800",
  verificationId: "32345678-1234-4123-8123-123456789abc",
  serviceDate: startsAt.slice(0, 10),
  coverageState: "ACTIVE",
  recordedAt: new Date().toISOString(),
};

function summaryHarness({ mode = "success" } = {}) {
  const booking = {
    id: "800",
    organization_id: "100",
    user_id: 400,
    other_party_id: 300,
    appointment_type_id: 700,
    date: startsAt,
    length: 45,
    notes: "CC-BOOK-" + input.operationId,
    deleted_at: null,
    is_group: false,
    pm_status: null,
  };
  const h = harness({ initial: [booking] });
  const documents = [];
  let writes = 0;
  return {
    get writes() {
      return writes;
    },
    async transport(url, options) {
      const { query, variables } = JSON.parse(options.body);
      if (query.includes("query ClearCheckIntakeSummary")) {
        assert.equal(variables.patient, "400");
        return Response.json({
          data: {
            currentUser,
            documents: {
              nodes: documents,
              page_info: { has_next_page: false },
            },
          },
        });
      }
      if (query.includes("mutation ClearCheckCreateIntakeSummary")) {
        writes++;
        const doc = variables.input;
        assert.equal(doc.share_with_rel, false);
        assert.equal(doc.include_in_charting, true);
        assert.equal(doc.org_level, false);
        assert.deepEqual(doc.share_users, []);
        assert.match(doc.description, /DEMO ONLY/);
        assert.match(doc.description, /not a payer determination/);
        assert.match(doc.description, /Coverage result: ACTIVE/);
        assert.equal(
          Buffer.from(doc.file_string.split(",")[1], "base64").toString(),
          doc.description,
        );
        if (mode === "unconfirmed") throw new Error("timeout");
        documents.push({
          id: "900",
          rel_user_id: doc.rel_user_id,
          display_name: doc.display_name,
          description: doc.description,
          metadata: doc.metadata,
          include_in_charting: true,
          shared: mode === "shared",
          shared_on_welcome: false,
          email_on_welcome: false,
          shared_with_dietitians: false,
          shared_users_count: 0,
          shared_user_groups_count: 0,
          owner: currentUser,
        });
        if (mode === "lost-response") throw new Error("timeout");
        return Response.json({
          data: { createDocument: { document: { id: "900" }, messages: [] } },
        });
      }
      return h.transport(url, options);
    },
  };
}

test("private mock summary is read back and reconciliation does not write", async () => {
  const h = summaryHarness();
  const expected = { kind: "CONFIRMED", externalDocumentId: "900" };
  assert.deepEqual(
    await dispatchHealthieIntakeSummaryOnce(
      summaryEnv,
      summaryInput,
      h.transport,
    ),
    expected,
  );
  assert.deepEqual(
    await reconcileHealthieIntakeSummary(summaryEnv, summaryInput, h.transport),
    expected,
  );
  assert.equal(h.writes, 1);
});

test("summary survives lost response without duplicate document", async () => {
  const h = summaryHarness({ mode: "lost-response" });
  assert.equal(
    (
      await dispatchHealthieIntakeSummaryOnce(
        summaryEnv,
        summaryInput,
        h.transport,
      )
    ).kind,
    "CONFIRMED",
  );
  assert.equal(h.writes, 1);
});

test("unconfirmed or improperly shared document requires review", async () => {
  for (const [mode, reason] of [
    ["unconfirmed", "WRITE_UNCONFIRMED"],
    ["shared", "DOCUMENT_CONFLICT"],
  ]) {
    const h = summaryHarness({ mode });
    const expected = { kind: "REVIEW", reason };
    assert.deepEqual(
      await dispatchHealthieIntakeSummaryOnce(
        summaryEnv,
        summaryInput,
        h.transport,
      ),
      expected,
    );
    assert.deepEqual(
      await reconcileHealthieIntakeSummary(
        summaryEnv,
        summaryInput,
        h.transport,
      ),
      expected,
    );
    assert.equal(h.writes, 1);
  }
});

test("disabled summary and non-mock provider refuse before network access", async () => {
  const forbidden = async () => assert.fail("unexpected network access");
  for (const patch of [
    { HEALTHIE_INTAKE_SUMMARY_ENABLED: "false" },
    { COVERAGE_PROVIDER: "stedi" },
  ]) {
    assert.deepEqual(
      await dispatchHealthieIntakeSummaryOnce(
        { ...summaryEnv, ...patch },
        summaryInput,
        forbidden,
      ),
      { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" },
    );
  }
});
