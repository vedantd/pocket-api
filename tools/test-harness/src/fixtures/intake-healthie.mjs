import assert from "node:assert/strict";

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

export function intakeHealthieFixture(startsAt) {
  const currentUser = { id: "300", organization_id: "100" };
  const patients = [];
  const policies = [];
  const appointments = [];
  const documents = [];
  const writes = [];
  const response = (data) => Response.json({ data });
  return {
    writes,
    patients,
    policies,
    appointments,
    documents,
    async transport(url, options) {
      assert.equal(url, "https://staging-api.gethealthie.com/graphql");
      const { query, variables } = JSON.parse(options.body);
      const input = variables.input;
      if (query.includes("ClearCheckSeedGroupDiscovery")) {
        return response({
          currentUser,
          userGroups: {
            nodes: [
              {
                id: "200",
                name: "ClearCheck Synthetic Demo",
                users_count: patients.length,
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
              },
            ],
          },
        });
      }
      if (query.includes("ClearCheckIntakeAvailability")) {
        assert.equal(variables.provider, "300");
        assert.equal(variables.type, "700");
        return response({
          currentUser,
          availableSlotsForRange: [
            {
              user_id: "300",
              date: startsAt,
              length: 45,
              appointment_id: null,
              is_fully_booked: false,
            },
          ],
        });
      }
      if (query.includes("ClearCheckIntakeRoster")) {
        return response({
          currentUser,
          users: {
            nodes: patients,
            page_info: { has_next_page: false, end_cursor: null },
          },
        });
      }
      if (query.includes("query ClearCheckConnection")) {
        return response({ currentUser });
      }
      if (query.includes("query ClearCheckPatientPolicies")) {
        return response({ currentUser, user: { ...patients[0], policies } });
      }
      if (query.includes("ClearCheckIntakeBookingRead")) {
        return response({
          currentUser,
          user: { ...patients[0], appointments },
        });
      }
      if (query.includes("query ClearCheckIntakeSummary")) {
        return response({
          currentUser,
          documents: { nodes: documents, page_info: { has_next_page: false } },
        });
      }
      if (query.includes("mutation ClearCheckCreateSeedPatient")) {
        assert.equal(patients.length, 0);
        assert.equal(input.dont_send_welcome, true);
        assert.equal(input.skipped_email, true);
        assert.equal(input.first_name, "Jane");
        assert.equal(input.last_name, "Doe");
        assert.equal(input.dob, "1971-01-01");
        const patient = {
          ...input,
          id: "400",
          organization_id: "100",
          is_patient: true,
          active: true,
        };
        patients.push(patient);
        writes.push("patient");
        return response({ createClient: { user: patient, messages: [] } });
      }
      if (query.includes("mutation ClearCheckAddSeedPolicy")) {
        assert.equal(policies.length, 0);
        assert.equal(input.id, "400");
        const policy = input.policies[0];
        assert.equal(policy.insurance_plan_id, "500");
        assert.equal(policy.num, "UHC123456");
        assert.equal(policy.holder_last, "Doe");
        policies.push({
          id: "600",
          user_id: "400",
          num: policy.num,
          group_num: null,
          holder_relationship: policy.holder_relationship,
          holder_first: policy.holder_first,
          holder_last: policy.holder_last,
          dob_to_use: policy.holder_dob,
          priority_type: policy.priority_type,
          effective_start: null,
          effective_end: null,
          updated_at: null,
          insurance_plan_id: "500",
          insurance_plan: {
            id: "500",
            payer_id: "87726",
            payer_name: "Synthetic UHC",
          },
        });
        writes.push("policy");
        return response({ updateClient: { user: patients[0], messages: [] } });
      }
      if (query.includes("mutation ClearCheckCreateSeedVisit")) {
        assert.equal(appointments.length, 0);
        assert.equal(input.enforce_availability, true);
        assert.equal(input.suppress_webhook_notifications, true);
        assert.equal(input.insurance_billing_enabled, false);
        assert.equal(input.datetime, startsAt);
        const appointment = {
          id: "800",
          organization_id: "100",
          user_id: 400,
          other_party_id: 300,
          appointment_type_id: 700,
          date: startsAt,
          length: 45,
          notes: input.notes,
          deleted_at: null,
          is_group: false,
          pm_status: null,
        };
        appointments.push(appointment);
        writes.push("appointment");
        return response({ createAppointment: { appointment, messages: [] } });
      }
      if (query.includes("mutation ClearCheckCreateIntakeSummary")) {
        assert.equal(documents.length, 0);
        assert.equal(input.share_with_rel, false);
        assert.equal(input.include_in_charting, true);
        assert.equal(input.org_level, false);
        assert.match(input.description, /Stedi test-mode response/);
        assert.match(input.description, /Coverage result: ACTIVE/);
        documents.push({
          id: "900",
          rel_user_id: input.rel_user_id,
          display_name: input.display_name,
          description: input.description,
          metadata: input.metadata,
          include_in_charting: true,
          shared: false,
          shared_on_welcome: false,
          email_on_welcome: false,
          shared_with_dietitians: false,
          shared_users_count: 0,
          shared_user_groups_count: 0,
          owner: currentUser,
        });
        writes.push("summary");
        return response({
          createDocument: { document: { id: "900" }, messages: [] },
        });
      }
      throw new Error("Unexpected fixture operation");
    },
  };
}
