# ADR 003: Organization-scoped membership

## Context
A user can access more than one clinic, with different roles per clinic.

## Decision
Model identities separately from organizations and use a composite-key membership relation. An organization and its initial owner membership are created in a single transaction. The actor comes from the authenticated session, never the request body. List queries are scoped by actor ID. NPI is stored as a string; the current validation checks its shape, not registry existence or provider authority.

## Consequences
The same identity can own multiple workspaces. Membership authorization and restricted clinical table credentials follow in dedicated increments. The initial list is capped at 200 workspaces; cursor pagination and organization creation quotas are required before public deployment at scale. Organization membership does not prove a clinic's identity or NPI ownership.
