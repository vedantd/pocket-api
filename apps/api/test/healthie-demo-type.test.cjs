const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  ensureHealthieDemoType,
  inspectHealthieOutboundPrerequisites,
  repairHealthieDemoTypeGroup,
} = require("../dist/ehr/providers/healthie/healthie.client");

test("dedicated demo type is scoped, reconciled, and never edited", async () => {
  const env = {
    NODE_ENV: "development",
    HEALTHIE_SANDBOX_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED: "true",
    HEALTHIE_SYNTHETIC_ORGANIZATION_ID: "451652",
    HEALTHIE_DEMO_CREATE_TYPE: "true",
    HEALTHIE_API_KEY: "synthetic",
  };
  const currentUser = { id: "3", organization_id: "451652" };
  const group = {
    id: "2",
    name: "ClearCheck Synthetic Demo",
    users_count: 0,
    onboarding_flow_id: null,
    recurring_forms_count: 0,
    user: currentUser,
  };
  let type;
  let writes = 0;
  const transport = async (url, request) => {
    assert.equal(url, "https://staging-api.gethealthie.com/graphql");
    const { query, variables } = JSON.parse(request.body);
    if (query.includes("ClearCheckSeedGroupDiscovery")) {
      return Response.json({
        data: {
          currentUser,
          userGroups: {
            nodes: [group],
            page_info: { has_next_page: false },
          },
        },
      });
    }
    if (query.includes("ClearCheckDemoTypeOrganization")) {
      assert.equal(variables.name, "ClearCheck Synthetic PT");
      return Response.json({
        data: {
          currentUser,
          appointmentTypes: {
            nodes: type ? [{ id: type.id, name: type.name, user_id: 3 }] : [],
            page_info: { has_next_page: false },
          },
        },
      });
    }
    if (query.includes("ClearCheckDemoTypeDetail")) {
      assert.equal(variables.type, "4");
      return Response.json({
        data: {
          currentUser: { ...currentUser, appointment_types: [type] },
        },
      });
    }
    if (query.includes("ClearCheckDemoType")) {
      return Response.json({
        data: {
          currentUser: {
            ...currentUser,
            appointment_types: type ? [{ id: type.id, name: type.name }] : [],
          },
        },
      });
    }
    if (query.includes("ClearCheckRepairDemoTypeGroup")) {
      assert.deepEqual(variables.input, {
        id: "4",
        specific_groups: true,
        bookable_by_groups: true,
        bookable_group_ids: ["2"],
        bookable_without_group: false,
        require_specific_providers: true,
        provider_ids_for_appt_type_connections: ["3"],
      });
      writes++;
      type.bookable_groups = [{ id: "2" }];
      throw new Error("Lost repair acknowledgement");
    }
    assert.match(query, /^mutation ClearCheckCreateDemoType/);
    const input = variables.input;
    assert.equal(input.clients_can_book, false);
    assert.equal(input.insurance_billing_enabled, false);
    assert.deepEqual(input.bookable_group_ids, ["2"]);
    assert.deepEqual(input.provider_ids_for_appt_type_connections, ["3"]);
    assert.equal(input.appointment_setting.send_booking_notice, false);
    writes++;
    type = {
      ...input,
      id: "4",
      available_contact_types: ["In Person"],
      has_specific_appointment_settings: true,
      bookable_groups: [{ id: "2" }],
      require_specific_providers: true,
      provider_appt_type_connections: [{ user_id: "3" }],
      form_requests_before_appointment: [],
      form_requests_after_appointment: [],
      form_requests_after_appointment_booking: [],
    };
    throw new Error("Lost mutation acknowledgement");
  };
  await assert.rejects(
    ensureHealthieDemoType({ ...env, NODE_ENV: "production" }, async () => {
      assert.fail("No requests allowed");
    }),
  );
  assert.deepEqual(await ensureHealthieDemoType(env, transport), {
    kind: "TYPE_READY",
    existed: false,
    typeId: "4",
  });
  assert.deepEqual(await ensureHealthieDemoType(env, transport), {
    kind: "TYPE_READY",
    existed: true,
    typeId: "4",
  });
  type.appointment_setting.send_booking_notice = true;
  assert.equal((await ensureHealthieDemoType(env, transport)).kind, "REVIEW");
  const checkpoint = await inspectHealthieOutboundPrerequisites(
    { apiKey: "synthetic" },
    "451652",
    transport,
  );
  assert.deepEqual(checkpoint, {
    kind: "REVIEW",
    checkpoint: "TYPE_SETTINGS",
    issues: ["appointment_setting.send_booking_notice"],
  });
  assert.equal(writes, 1);
  const repairEnv = { ...env, HEALTHIE_DEMO_REPAIR_TYPE_GROUP: "true" };
  await assert.rejects(repairHealthieDemoTypeGroup(env, transport));
  assert.equal((await repairHealthieDemoTypeGroup(repairEnv, transport)).kind, "REVIEW");
  type.appointment_setting.send_booking_notice = false;
  type.bookable_groups = [{ id: "other-group" }];
  assert.deepEqual(await repairHealthieDemoTypeGroup(repairEnv, transport), {
    kind: "REVIEW",
    checkpoint: "REPAIR_SCOPE",
  });
  type.bookable_groups = [];
  type.provider_appt_type_connections = [{ user_id: "other-provider" }];
  assert.deepEqual(await repairHealthieDemoTypeGroup(repairEnv, transport), {
    kind: "REVIEW",
    checkpoint: "REPAIR_SCOPE",
  });
  type.provider_appt_type_connections = [{ user_id: "3" }];
  assert.deepEqual(await repairHealthieDemoTypeGroup(repairEnv, transport), {
    kind: "GROUP_REPAIRED",
  });
  assert.deepEqual(await repairHealthieDemoTypeGroup(repairEnv, transport), {
    kind: "GROUP_ALREADY_CONFIRMED",
  });
  assert.equal(writes, 2);
});
