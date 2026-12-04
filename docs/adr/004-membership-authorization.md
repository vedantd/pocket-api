# ADR 004: Explicit membership permissions

## Decision
Organization routes use an authenticated actor and a fresh database membership lookup for the selected organization. Each protected route declares a permission; absent metadata fails closed. Clinic staff can operate clinical workflows but cannot manage membership or organization settings. Viewers are read-only. Owner-only renaming rechecks and locks the membership inside the mutation transaction.

## Consequences
The same session can use different roles in different workspaces; revoked memberships fail subsequent requests. Application-level checks are not a substitute for tenant-aware foreign keys and RLS (next work package). Membership mutations must follow a consistent lock order with organization settings mutations. No invitation redemption is implemented yet; email ownership needs a verified challenge before invitations can safely grant access.
