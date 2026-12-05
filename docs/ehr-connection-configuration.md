# Sandbox EHR connection and mapping storage

The existing EHR connection and typed resource links remain unchanged.
An additive migration adds sandbox connection configuration with a fixed
provider, verified external organization identifier and opaque credential
reference. No secrets or configurable network destinations are stored.
An external organization and a credential reference cannot be attached to
multiple connections. Registration must map uniqueness conflicts to a
generic error so another tenant's configuration is not exposed.

Payer mappings require both the external plan and payer identifier and
an explicitly chosen eligibility provider and payer ID. Service mappings
bind the external appointment type to a therapy service and clinic time
zone. Both are scoped to the configured connection. Database constraints
and forced RLS apply even to restricted API logins.

This is storage only. There is no HTTP registration command, live secret
resolution, connection verification, rotation or mapping editing yet.
The application must verify the account identity against the configured
organization and validate the IANA time zone before using mappings.
Mapping to Stedi does not authorize live payer requests. The current
synthetic-only importer and worker guardrails stay unchanged.
