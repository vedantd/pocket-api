# Healthie patient and insurance retrieval

This read-only adapter requests a single operator-selected synthetic
patient and all associated policies using the pinned 2025-11-30 schema.
It checks the account organization before querying, and verifies the
returned patient and policy ownership. The response is bounded by the
existing transport and limited to 25 policies.

Preserve source priority, relationship, member/group identifiers,
subscriber identity, policy period, source update time and insurance plan
identifiers. Missing and inactive policies remain explicit; payer IDs are
not translated to Stedi payer IDs. No clinical import or coverage decision
is made. Unexpected identity, duplicate policies, mismatched plan IDs,
malformed dates and oversized collections fail closed.

References:
- https://docs.gethealthie.com/reference/2025-11-30/queries/user
- https://docs.gethealthie.com/reference/2025-11-30/objects/user
- https://docs.gethealthie.com/reference/2025-11-30/objects/policy
- https://docs.gethealthie.com/reference/2025-11-30/objects/insuranceplan

No authenticated response has yet been validated. The next layer will map
these records into canonical clinical candidates and actionable review
reasons without discarding unsupported fields. Only synthetic data is
permitted; the reader is not exposed to HTTP callers.
