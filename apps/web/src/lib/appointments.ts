import { apiRequest, clinicPath } from "./api.ts";
import type { ServiceType } from "./verifications";

export interface ScheduleInput {
  scheduledAt: string;
  timeZone: string;
}

export interface AppointmentInput extends ScheduleInput {
  patientId: string;
  policyId: string;
  serviceType: ServiceType;
}

export interface Appointment extends AppointmentInput {
  id: string;
  serviceDate: string;
  status: "scheduled" | "cancelled" | "needs_review";
  revision: number;
  createdAt: string;
}

export interface AppointmentListItem extends Appointment {
  patientName: string;
}

export interface AppointmentPage {
  appointments: AppointmentListItem[];
  nextCursor: string | null;
}

export function listAppointments(
  clinicId: string,
  cursor: string | null,
  signal: AbortSignal,
  serviceDate?: string,
) {
  const path = clinicPath(clinicId, "/appointments");
  const params = new URLSearchParams();
  if (cursor) params.set("after", cursor);
  if (serviceDate) params.set("serviceDate", serviceDate);
  const query = params.toString();
  return apiRequest<AppointmentPage>(path + (query ? "?" + query : ""), {
    signal,
  });
}

export function createAppointment(clinicId: string, input: AppointmentInput) {
  return apiRequest<Appointment>(clinicPath(clinicId, "/appointments"), {
    method: "POST",
    body: input,
  });
}

function appointmentPath(clinicId: string, id: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  ) {
    throw new Error("Invalid appointment ID");
  }
  return clinicPath(clinicId, "/appointments/" + id);
}

export function getAppointment(
  clinicId: string,
  id: string,
  signal: AbortSignal,
) {
  return apiRequest<Appointment>(appointmentPath(clinicId, id), { signal });
}

export function cancelAppointment(
  clinicId: string,
  id: string,
  revision: number,
) {
  return apiRequest<Appointment>(appointmentPath(clinicId, id) + "/cancel", {
    method: "POST",
    body: { revision },
  });
}

export function retireAppointmentSourceReview(
  clinicId: string,
  id: string,
  revision: number,
) {
  return apiRequest<Appointment>(
    appointmentPath(clinicId, id) + "/retire-source-review",
    { method: "POST", body: { revision } },
  );
}

export function rescheduleAppointment(
  clinicId: string,
  id: string,
  input: ScheduleInput & { policyId: string; revision: number },
) {
  return apiRequest<Appointment>(
    appointmentPath(clinicId, id) + "/reschedule",
    {
      method: "POST",
      body: input,
    },
  );
}

// An explicit UTC instant avoids silently interpreting an ambiguous local
// wall-clock time at a daylight-saving transition. The clinic's display zone
// is sent separately and the server derives the service date.
export function utcSchedule(value: string, timeZone: string): ScheduleInput {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new Error("Enter a UTC date and time");
  }
  const instant = new Date(value + ":00Z");
  if (
    !Number.isFinite(instant.getTime()) ||
    instant.toISOString().slice(0, 16) !== value ||
    instant.getUTCFullYear() < 1900 ||
    instant.getUTCFullYear() > 9998
  ) {
    throw new Error("Invalid UTC date and time");
  }
  new Intl.DateTimeFormat("en-US", { timeZone });
  return { scheduledAt: instant.toISOString(), timeZone };
}

export function appointmentLabel(appointment: Appointment): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: appointment.timeZone,
  }).format(new Date(appointment.scheduledAt));
}

export function localAppointmentTime(
  instant: string,
  timeZone: string,
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return (
    part("year") +
    "-" +
    part("month") +
    "-" +
    part("day") +
    "T" +
    part("hour") +
    ":" +
    part("minute")
  );
}

// Resolve wall-clock time by round-tripping candidate offsets. Reject gaps
// and overlaps rather than silently choosing an instant at a DST transition.
export function clinicSchedule(value: string, timeZone: string): ScheduleInput {
  const wall = Date.parse(utcSchedule(value, timeZone).scheduledAt);
  const matches = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const sample = wall + hours * 3_600_000;
    const displayed = localAppointmentTime(
      new Date(sample).toISOString(),
      timeZone,
    );
    const offset = Date.parse(displayed + ":00Z") - sample;
    const candidate = wall - offset;
    if (
      localAppointmentTime(new Date(candidate).toISOString(), timeZone) ===
      value
    ) {
      matches.add(candidate);
    }
  }
  if (matches.size !== 1) {
    throw new Error(
      matches.size === 0
        ? "This local time does not exist in the selected time zone. Choose another time."
        : "This local time occurs twice in the selected time zone. Choose another time.",
    );
  }
  const instant = [...matches][0];
  if (instant === undefined) throw new Error("Invalid local time");
  return { scheduledAt: new Date(instant).toISOString(), timeZone };
}
