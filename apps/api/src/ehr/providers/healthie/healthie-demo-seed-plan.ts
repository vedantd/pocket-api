// Pure, deterministic manifest. No provider requests or clinical writes.
export function healthieDemoSeedPlan(
  groupId: string,
  providerId: string,
  appointmentTypeId: string,
  startDay: string,
  planIds: readonly [string, string],
) {
  const validId = (value: string) => /^[0-9]{1,20}$/.test(value);
  if (
    ![groupId, providerId, appointmentTypeId, ...planIds].every(validId) ||
    planIds[0] === planIds[1] ||
    !/^\d{4}-\d{2}-\d{2}$/.test(startDay)
  ) {
    throw new Error(
      "Explicit demo group, provider, type and two plans required",
    );
  }
  const start = new Date(startDay + "T00:00:00Z");
  if (
    !Number.isFinite(start.getTime()) ||
    start.toISOString().slice(0, 10) !== startDay
  ) {
    throw new Error("Invalid seed date");
  }
  const names = [
    "Avery",
    "Jordan",
    "Morgan",
    "Casey",
    "Riley",
    "Taylor",
    "Cameron",
    "Reese",
    "Skyler",
    "Parker",
    "Jamie",
    "Quinn",
    "Emerson",
    "Rowan",
    "Finley",
    "Harper",
    "Robin",
    "Drew",
    "Sage",
    "Alex",
  ];
  return names.map((first, index) => {
    const marker = "CC-DEMO-" + groupId + "-" + (index + 1);
    const dob = (1970 + index).toString() + "-06-15";
    const last = "Demo";
    const memberId =
      index < 14
        ? "TEST-ACTIVE"
        : index < 17
          ? "TEST-INACTIVE"
          : index < 19
            ? "TEST-UNKNOWN"
            : "TEST-UNCERTAIN";
    return {
      patient: {
        record_identifier: marker,
        first_name: first,
        last_name: last,
        dob,
        dietitian_id: providerId,
        user_group_id: groupId,
        timezone: "America/New_York",
        skipped_email: true,
        dont_send_welcome: true,
      },
      policy: {
        insurance_plan_id: index % 2 === 0 ? planIds[0] : planIds[1],
        num: memberId,
        holder_relationship: "Self",
        holder_first: first,
        holder_last: last,
        holder_dob: dob,
        priority_type: "primary",
      },
      appointments: Array.from({ length: index < 10 ? 2 : 1 }, (_, visit) => {
        const day = new Date(start);
        day.setUTCDate(day.getUTCDate() + Math.floor(index / 5) + visit * 4);
        return {
          marker: marker + "-visit-" + (visit + 1),
          appointment_type_id: appointmentTypeId,
          other_party_id: providerId,
          datetime:
            day.toISOString().slice(0, 10) +
            "T" +
            String(9 + (index % 5)).padStart(2, "0") +
            ":00:00",
          timezone: "America/New_York",
          suppress_webhook_notifications: true,
        };
      }),
    };
  });
}
