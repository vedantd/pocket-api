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
  status: "scheduled" | "cancelled";
  revision: number;
  createdAt: string;
}

export interface AppointmentPage {
  appointments: Appointment[];
  nextCursor: string | null;
}

export function listAppointments(
  clinicId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const path = clinicPath(clinicId, "/appointments");
  return apiRequest<AppointmentPage>(
    path + (cursor ? "?after=" + encodeURIComponent(cursor) : ""),
    { signal },
  );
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
