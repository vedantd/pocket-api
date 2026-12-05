import { apiRequest, clinicPath } from "./api.ts";

export interface AuditEvent {
  id: string;
  actorKind: "USER" | "SYSTEM";
  actorId: string | null;
  action: string;
  resourceId: string;
  occurredAt: string;
}

export interface AuditPage {
  events: AuditEvent[];
  nextCursor: string | null;
}

export function fetchAudit(
  clinicId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const path = clinicPath(clinicId, "/audit");
  return apiRequest<AuditPage>(
    path + (cursor ? "?after=" + encodeURIComponent(cursor) : ""),
    { signal },
  );
}
