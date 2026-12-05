import { apiRequest, clinicPath } from "./api.ts";
import type { ClinicRole } from "./api.ts";

export interface Member {
  userId: string;
  email: string;
  role: ClinicRole;
  joinedAt: string;
}

export interface MemberPage {
  members: Member[];
  nextCursor: string | null;
}

export type InvitableRole = Exclude<ClinicRole, "owner">;

export interface Invitation {
  id: string;
  email: string;
  role: InvitableRole;
  expiresAt: string;
  delivered: boolean;
}

export function listMembers(
  clinicId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const path = clinicPath(clinicId, "/members");
  return apiRequest<MemberPage>(
    path + (cursor ? "?after=" + encodeURIComponent(cursor) : ""),
    { signal },
  );
}

function memberPath(clinicId: string, userId: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      userId,
    )
  ) {
    throw new Error("Invalid member ID");
  }
  return clinicPath(clinicId, "/members/" + userId);
}

export function updateMember(
  clinicId: string,
  userId: string,
  role: ClinicRole,
) {
  return apiRequest<Member>(memberPath(clinicId, userId), {
    method: "PATCH",
    body: { role },
  });
}

export function removeMember(clinicId: string, userId: string) {
  return apiRequest<void>(memberPath(clinicId, userId), { method: "DELETE" });
}

export function inviteMember(
  clinicId: string,
  email: string,
  role: InvitableRole,
) {
  return apiRequest<Invitation>(clinicPath(clinicId, "/invitations"), {
    method: "POST",
    body: { email, role },
  });
}

export function acceptInvitation(token: string) {
  return apiRequest<{ organizationId: string; role: ClinicRole }>(
    "/v1/invitations/accept",
    { method: "POST", body: { token } },
  );
}
