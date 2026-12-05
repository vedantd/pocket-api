# Healthie revision-aware import preparation

The internal import plan joins the validated patient/policy/appointment read
with an exact tenant-authorized payer and service mapping. It passes all
clinical facts through the existing canonical mapper and rejects missing or
ambiguous primary coverage, cross-patient records, unsupported visit state,
missing source revisions, and non-mock eligibility mappings.

Policy and appointment timestamps are canonical UTC text with nine fractional
digits; ordering retains precision beyond JavaScript milliseconds and does
not depend on a lossy database timestamp round trip. The provider does not
currently expose a validated patient revision; patient content must still be
checked against the local record under lock. Newer evidence is not permission
to overwrite local clinical changes. The revision classifier distinguishes
first observation, exact replay, unchanged advance, stale data, conflicting
same-revision content, and changed content requiring review.

The plan has no routes, secret retrieval, writes, or live requests. It does
not imply that clinical records are imported. The next persistence slice
must reauthorize and recheck connection/mapping scope, store source revisions
transactionally with links, compare existing content under the import lock,
and keep verification evidence immutable. Automatic eligibility submission
must be idempotent and remain gated on the selected provider.

## Integration acceptance checklist (2026-12-05)

- [x] Consolidated sandbox readers and synthetic EHR baseline (#183).
- [x] Tenant-scoped mapping resolution (#185), all four CI gates passed.
- [ ] Trusted-main Healthie identity probe (#190; CI pending on reconciled head).
- [ ] Bounded Stedi diagnostics (#191; CI pending on reconciled head).
- [ ] Complete Healthie read batch (#192; CI pending on reconciled head).
- [ ] Revision-aware import planning (this branch; CI pending).
- [ ] Transactional clinical import, persisted source revision and replay safety.
- [ ] Durable automatic verification and bounded polling.
- [ ] Authenticated Stedi coverage and supported benefits evidence.
- [ ] Healthie clinical read proof using explicitly synthetic fixture identifiers.
- [ ] Browser integration UX and end-to-end regression evidence.
- [ ] Webhooks only after signing secret and HTTPS endpoint are available.

No new live requests are made by the preparation slice. Stedi's previous
authenticated result remains UNCERTAIN. Healthie requires an approved synthetic
patient ID, expected sandbox organization ID and bounded appointment window
before the clinical read checkpoint; no enumeration is permitted.
