const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  ensureHealthieDemoType,
  inspectHealthieOutboundPrerequisites,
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
  let availabilityCalls = 0;
  let availabilityMode = "empty";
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
    if (query.includes("ClearCheckIntakeAvailability")) {
      availabilityCalls++;
      assert.equal(variables.provider, "3");
      assert.equal(variables.type, "4");
      assert.equal(
        Date.parse(variables.end) - Date.parse(variables.start),
        86400000,
      );
      const available = availabilityMode === "later" && availabilityCalls === 3;
      const malformed = availabilityMode === "malformed";
      return Response.json({
        data: {
          currentUser,
          availableSlotsForRange:
            available || malformed
              ? [
                  {
                    user_id: malformed ? "other" : "3",
                    date: variables.start,
                    length: 45,
                    appointment_id: null,
                    is_fully_booked: false,
                  },
                ]
              : [],
        },
      });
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
  // The operator-managed staff-only type has no client group booking
  // restrictions and must never automatically change a patient's group.
  Object.assign(type, {
    bookable_by_groups: false,
    bookable_groups: [],
    user_group_id: null,
    require_specific_providers: true,
    provider_appt_type_connections: [{ user_id: "3" }],
  });
  type.user_group_id = "";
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
  type.appointment_setting.send_booking_notice = false;
  type.clients_can_book = true;
  type.user_group_id = "2";
  type.provider_appt_type_connections = [{ user_id: "other-provider" }];
  assert.deepEqual(
    await inspectHealthieOutboundPrerequisites(
      { apiKey: "synthetic" },
      "451652",
      transport,
    ),
    {
      kind: "REVIEW",
      checkpoint: "TYPE_SETTINGS",
      issues: [
        "clients_can_book",
        "user_group_id",
        "provider_appt_type_connections",
      ],
      groupAssignment: "NONEMPTY_STRING",
    },
  );
  type.clients_can_book = false;
  type.provider_appt_type_connections = [{ user_id: "3" }];
  for (const [value, groupAssignment] of [
    [undefined, "MISSING"],
    ["0", "ZERO_STRING"],
    ["2", "NONEMPTY_STRING"],
    [0, "UNEXPECTED_TYPE"],
  ]) {
    type.user_group_id = value;
    assert.deepEqual(
      await inspectHealthieOutboundPrerequisites(
        { apiKey: "synthetic" },
        "451652",
        transport,
      ),
      {
        kind: "REVIEW",
        checkpoint: "TYPE_SETTINGS",
        issues: ["user_group_id"],
        groupAssignment,
      },
    );
  }
  type.user_group_id = null;
  const now = new Date("2026-12-07T15:00:00.000Z");
  const inspect = () =>
    inspectHealthieOutboundPrerequisites(
      { apiKey: "synthetic" },
      "451652",
      transport,
      now,
    );
  assert.deepEqual(await inspect(), {
    kind: "REVIEW",
    checkpoint: "NO_CONFIRMED_SLOT",
    windowsChecked: 7,
    returned: 0,
    unavailable: 0,
  });
  assert.equal(availabilityCalls, 7);
  availabilityCalls = 0;
  availabilityMode = "later";
  assert.deepEqual(await inspect(), {
    kind: "SLOT_FOUND",
    serviceDate: "2026-12-10",
  });
  assert.equal(availabilityCalls, 3);
  availabilityCalls = 0;
  availabilityMode = "malformed";
  assert.deepEqual(await inspect(), {
    kind: "REVIEW",
    checkpoint: "AVAILABILITY_SHAPE",
    returned: 1,
    malformed: 1,
  });
  assert.equal(availabilityCalls, 1);
  assert.equal(writes, 1);
});
