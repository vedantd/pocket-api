import { apiRequest, clinicPath } from "./api.ts";

export type StageState =
  | "NOT_STARTED"
  | "RESERVED"
  | "NEEDS_RECONCILIATION"
  | "CONFIRMED";

export interface IntakeStatus {
  patient: StageState;
  policy: StageState;
  booking: StageState;
  summary: StageState;
  contextCurrent: boolean;
  appointmentRevision: number;
  durationMinutes: number;
  startsAt: string;
  verification: {
    id: string;
    executionState:
      | "QUEUED"
      | "PROCESSING"
      | "COMPLETED"
      | "FAILED"
      | "NEEDS_REVIEW";
    coverageState: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  } | null;
}

export interface IntakeSlot {
  startsAt: string;
  durationMinutes: number;
}

export interface IntakeCapture {
  requestId: string;
  firstName: string;
  dateOfBirth: string;
  memberId: string;
  startsAt: string;
  durationMinutes: number;
}

export type IntakeReadiness =
  | { kind: "UNAVAILABLE" }
  | {
      kind: "READY";
      mode: "SYNTHETIC_MOCK" | "STEDI_SANDBOX";
      summaryEnabled: boolean;
    };

const prefix = "/ehr/healthie/intake";
const path = (clinic: string, suffix = "") =>
  clinicPath(clinic, prefix + suffix);

export function intakeReadiness(clinic: string, signal?: AbortSignal) {
  return apiRequest<IntakeReadiness>(path(clinic), signal ? { signal } : {});
}

export function intakeStatus(
  clinic: string,
  appointmentId: string,
  signal?: AbortSignal,
) {
  return apiRequest<IntakeStatus>(
    path(clinic, "/appointments/" + appointmentId),
    signal ? { signal } : {},
  );
}

export function intakeSlots(clinic: string, start: string, end: string) {
  return apiRequest<
    { kind: "SLOTS"; slots: IntakeSlot[] } | { kind: "REVIEW"; reason: string }
  >(path(clinic, "/slots"), { method: "POST", body: { start, end } });
}

export function captureIntake(clinic: string, input: IntakeCapture) {
  return apiRequest<{
    patientId: string;
    policyId: string;
    appointmentId: string;
    durationMinutes: number;
  }>(path(clinic, "/capture"), { method: "POST", body: input });
}

export function prepareIntake(clinic: string, appointmentId: string) {
  return apiRequest<{ kind: string }>(path(clinic, "/prepare"), {
    method: "POST",
    body: { appointmentId },
  });
}

export function bookIntake(
  clinic: string,
  appointmentId: string,
  status: IntakeStatus,
) {
  if (
    !status.contextCurrent ||
    status.verification?.executionState !== "COMPLETED"
  ) {
    throw new Error("Current completed verification required");
  }
  return apiRequest<{ kind: string }>(path(clinic, "/book"), {
    method: "POST",
    body: {
      appointmentId,
      verificationId: status.verification.id,
      revision: status.appointmentRevision,
      startsAt: status.startsAt,
      durationMinutes: status.durationMinutes,
      confirmedByStaff: true,
    },
  });
}

export function writeIntakeSummary(clinic: string, verificationId: string) {
  return apiRequest<{ kind: string }>(path(clinic, "/summary"), {
    method: "POST",
    body: { verificationId },
  });
}
