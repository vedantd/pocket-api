import type { MembershipRole } from "./membership-policy";

export function canManageMember(
  actor: MembershipRole,
  current: MembershipRole,
  next: MembershipRole | null,
): boolean {
  if (actor === "owner") return true;
  if (actor !== "administrator") return false;
  return (
    (current === "staff" || current === "viewer") &&
    (next === null || next === "staff" || next === "viewer")
  );
}
