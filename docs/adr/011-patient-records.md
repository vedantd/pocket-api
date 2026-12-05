# Patient record storage

Patient records contain only the demographic fields needed for eligibility: given name, family name and date of birth. Names are trimmed and bounded; dates are PostgreSQL DATE values, with a provisional lower bound of 1900 and an upper bound of the UTC creation date. Dates are not timestamps and must not be converted through local time zones in API serialization.

The composite primary key (organization_id,id) allows downstream insurance and appointment foreign keys to enforce tenant consistency. Forced RLS applies even if an application query omits its organization predicate; the API role can only select and insert. No worker access, updates or deletion are granted in this increment.

Tests use actual restricted API credentials against the real patient table. This is a synthetic-data product; real patient data and public deployment are prohibited until additional safeguards are in place. Patient HTTP endpoints and audit attribution follow separately.

HTTP routes support create, detail and 50-item UUID keyset pages. Stable immutable UUID ordering avoids offset duplication but does not promise snapshot semantics during concurrent inserts. Dates serialize as calendar strings, not local JavaScript Date objects. Demographic edits, duplicate reconciliation, search and atomic audit events are deferred to later increments. Unknown request fields are rejected.

A demographic correction replaces the three validated fields while preserving patient identity and references. An explicit revision prevents stale concurrent changes; the mutation locks the patient, increments revision and records a non-PII audit event atomically. The birth date cannot be later than the original UTC creation date. No deletion or merge semantics. Future eligibility requests must capture patient revision and immutable demographic snapshots; correction does not rewrite past evidence.
