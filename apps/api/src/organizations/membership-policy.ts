export type MembershipRole = "owner" | "administrator" | "staff" | "viewer";

export type Permission =
  | "organization:read"
  | "organization:manage"
  | "team:manage"
  | "clinic:read"
  | "clinic:write"
  | "eligibility:submit"
  | "eligibility:export"
  | "eligibility:review"
  | "audit:read";

const all: readonly Permission[] = [
  "organization:read",
  "organization:manage",
  "team:manage",
  "clinic:read",
  "clinic:write",
  "eligibility:submit",
  "eligibility:review",
  "eligibility:export",
  "audit:read",
];
const permissions: Record<MembershipRole, readonly Permission[]> = {
  owner: all,
  administrator: all.filter(
    (permission) => permission !== "organization:manage",
  ),
  staff: [
    "organization:read",
    "clinic:read",
    "clinic:write",
    "eligibility:submit",
    "eligibility:review",
  ],
  viewer: ["organization:read", "clinic:read"],
};

export function hasPermission(role: string, permission: Permission): boolean {
  return (
    Object.hasOwn(permissions, role) &&
    permissions[role as MembershipRole].includes(permission)
  );
}
