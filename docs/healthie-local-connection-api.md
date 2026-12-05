# Local Healthie connection API

The owner-only local HTTP surface is disabled by default. Explicitly enable
HEALTHIE_LOCAL_HTTP_ENABLED=true in development with HOST=127.0.0.1 and a
loopback database. It is unavailable in test, production and synthetic
cloud. The development launcher passes the sandbox credential and its local
tenant/reference binding only to the API, not to Next.js or the worker.
Use ignored environment configuration or exported shell values only.

GET /v1/organizations/:organizationId/ehr/healthie reports AVAILABLE,
REGISTERED (with local connection ID) or UNAVAILABLE. REGISTERED describes
persisted configuration, not current provider health. POST to the same
path plus /connect with an empty JSON object performs authenticated
organization discovery. No external IDs, URLs or credentials are accepted
from the caller. Existing registrations replay without a network request.
A local in-process cooldown limits connection attempts; no distributed
rate limiter or background polling is provided. Both requests require
the existing owner permission and session guard; registration reauthorizes
in its transaction. No clinical data is read by either route.

This is the API boundary for a future settings UI. Clinical sync remains
internal and mock-only; the live read checkpoint must be completed first.
No live provider call is performed by the tests in this change.
