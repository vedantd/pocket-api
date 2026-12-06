const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  executeHealthieDemoSeed,
} = require("../dist/ehr/providers/healthie/healthie.client");

function fixture() {
  const start = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const env = {
    NODE_ENV: "development",
    HEALTHIE_API_KEY: "synthetic",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_DEMO_COHORT_CONFIRMED: "true",
    HEALTHIE_DEMO_SEED_EXECUTE: "true",
    HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED: "true",
    HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED: "false",
    COVERAGE_PROVIDER: "mock",
    HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "1",
    HEALTHIE_DEMO_GROUP_ID: "2",
    HEALTHIE_DEMO_SEED_PROVIDER_ID: "3",
    HEALTHIE_DEMO_APPOINTMENT_TYPE_ID: "4",
    HEALTHIE_DEMO_SEED_PLAN_A: "5",
    HEALTHIE_DEMO_SEED_PLAN_B: "6",
    HEALTHIE_DEMO_SEED_START_DAY: start,
  };
  const currentUser = { id: "3", organization_id: "1" };
  const patients = new Map();
  const appointments = new Map();
  const writes = { patients: 0, policies: 0, visits: 0, confirmations: 0 };
  const events = { nextPages: 0, rejectReadBack: false };
  const data = (value) => Response.json({ data: value });

  const transport = async (url, request) => {
    assert.equal(url, "https://staging-api.gethealthie.com/graphql");
    assert.equal(request.redirect, "error");
    const { query, variables } = JSON.parse(request.body);
    if (query.includes("ClearCheckConnection")) return data({ currentUser });
    if (query.includes("ClearCheckSeedGroup")) {
      assert.equal(variables.id, "2");
      return data({
        currentUser,
        userGroup: {
          id: "2",
          name: "ClearCheck Synthetic Demo",
          user_ids: [...patients.keys()],
          users_count: patients.size,
          onboarding_flow_id: null,
          recurring_forms_count: 0,
          user: currentUser,
        },
      });
    }
    if (query.includes("ClearCheckDemoRoster")) {
      assert.equal(variables.group, "2");
      const offset = variables.after ? Number(variables.after) : 0;
      if (offset) events.nextPages++;
      const nodes = [...patients.values()].slice(offset, offset + 10);
      return data({
        currentUser,
        users: {
          nodes,
          page_info: {
            has_next_page: offset + 10 < patients.size,
            end_cursor: String(offset + 10),
          },
        },
      });
    }
    if (query.includes("ClearCheckPatientPolicies")) {
      const user = patients.get(variables.patient);
      assert.ok(user);
      return data({ currentUser, user });
    }
    if (query.includes("ClearCheckPatientAppointments")) {
      const user = patients.get(variables.patient);
      assert.ok(user);
      const visits = [...appointments.values()].filter(
        (visit) => String(visit.user_id) === user.id,
      );
      return data({
        currentUser,
        user: {
          ...user,
          appointments: events.rejectReadBack ? [] : visits,
        },
      });
    }
    const input = variables.input;
    if (query.includes("ClearCheckCreateSeedPatient")) {
      assert.equal(input.user_group_id, "2");
      assert.equal(input.dietitian_id, "3");
      assert.equal(input.skipped_email, true);
      assert.equal(input.dont_send_welcome, true);
      assert.equal(Object.hasOwn(input, "email"), false);
      assert.equal(Object.hasOwn(input, "phone_number"), false);
      const user = {
        ...input,
        id: String(100 + ++writes.patients),
        organization_id: "1",
        is_patient: true,
        active: true,
        policies: [],
      };
      patients.set(user.id, user);
      return data({ createClient: { user, messages: null } });
    }
    if (query.includes("ClearCheckAddSeedPolicy")) {
      const user = patients.get(input.id);
      assert.ok(user);
      assert.equal(user.policies.length, 0);
      assert.equal(input.policies.length, 1);
      const policy = input.policies[0];
      assert.match(policy.num, /^TEST-/);
      assert.ok(["5", "6"].includes(policy.insurance_plan_id));
      user.policies.push({
        ...policy,
        id: String(200 + ++writes.policies),
        user_id: user.id,
        group_num: null,
        dob_to_use: policy.holder_dob,
        effective_start: null,
        effective_end: null,
        updated_at: null,
        insurance_plan: {
          id: policy.insurance_plan_id,
          payer_id: "mock",
          payer_name: "Synthetic plan",
        },
      });
      return data({ updateClient: { user, messages: [] } });
    }
    if (query.includes("ClearCheckCreateSeedVisit")) {
      assert.ok(patients.has(input.user_id));
      assert.equal(input.other_party_id, "3");
      assert.equal(input.appointment_type_id, "4");
      assert.equal(input.insurance_billing_enabled, false);
      assert.equal(input.price, "0");
      assert.equal(input.suppress_webhook_notifications, true);
      assert.equal(input.contact_type, "In Person");
      const appointment = {
        id: String(300 + ++writes.visits),
        organization_id: "1",
        user_id: Number(input.user_id),
        appointment_type_id: Number(input.appointment_type_id),
        appointment_category: "Individual",
        is_group: false,
        date: input.datetime + "Z",
        updated_at: start + "T00:00:00Z",
        deleted_at: null,
        confirmed: false,
        client_confirmed: false,
        pm_status: null,
      };
      appointments.set(appointment.id, appointment);
      return data({ createAppointment: { appointment, messages: [] } });
    }
    if (query.includes("ClearCheckConfirmSeedVisit")) {
      const appointment = appointments.get(input.id);
      assert.ok(appointment);
      assert.equal(input.skip_notification_email, true);
      assert.equal(input.suppress_webhook_notifications, true);
      appointment.confirmed = input.confirmed;
      appointment.client_confirmed = input.client_confirmed;
      writes.confirmations++;
      return data({ updateAppointment: { appointment, messages: [] } });
    }
    assert.fail("Unexpected Healthie document");
  };
  return { env, transport, patients, appointments, writes, events };
}

test("full cohort seed confirms every persisted record and refuses a replay", async () => {
  const f = fixture();
  assert.deepEqual(await executeHealthieDemoSeed(f.env, f.transport), {
    patients: 20,
    policies: 20,
    appointments: 30,
  });
  assert.deepEqual(f.writes, {
    patients: 20,
    policies: 20,
    visits: 30,
    confirmations: 30,
  });
  assert.equal(f.patients.size, 20);
  assert.equal(f.appointments.size, 30);
  assert.ok(f.events.nextPages > 0);
  assert.equal(
    new Set([...f.appointments.values()].map((visit) => visit.date)).size,
    30,
  );
  await assert.rejects(
    executeHealthieDemoSeed(f.env, f.transport),
    /Empty demo group required/,
  );
  assert.equal(f.writes.patients, 20);
  assert.equal(f.writes.visits, 30);
});

test("missing persisted visit halts seeding and protects partial records on replay", async () => {
  const f = fixture();
  f.events.rejectReadBack = true;
  await assert.rejects(
    executeHealthieDemoSeed(f.env, f.transport),
    /appointment read-back failed/,
  );
  assert.deepEqual(f.writes, {
    patients: 1,
    policies: 1,
    visits: 2,
    confirmations: 2,
  });
  f.events.rejectReadBack = false;
  await assert.rejects(
    executeHealthieDemoSeed(f.env, f.transport),
    /Empty demo group required/,
  );
  assert.equal(f.writes.patients, 1);
  assert.equal(f.writes.visits, 2);
});
