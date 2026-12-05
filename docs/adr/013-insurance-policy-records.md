# Insurance policy records

A patient can have multiple insurance policies; enabled policies occupy distinct priorities 1–3. This is a provisional demo ordering constraint rather than a determination of coordination of benefits. Enabled is administrative state, not verified coverage. The payer identifier and display name are separate; no payer directory or external validation is claimed.

Self relationships derive subscriber demographics from the patient. Dependent relationships require subscriber names and calendar birth date. Member and group identifiers are sensitive; list endpoints must mask them and omit subscriber demographics. Immutable verification snapshots will preserve the request context. No raw policy details belong in audit events.

Composite tenant/patient foreign keys prevent cross-clinic references, and the triple uniqueness constraint supports appointment consistency. Forced RLS and explicit SELECT/INSERT grants apply to the API. Edits, disabling and patient-policy HTTP routes follow separately; creation must include an atomic audit event. No worker grants, real patient data or production claim.

Patient-scoped create/list endpoints return only masked identifiers and no subscriber demographics. Identifiers of four characters or fewer are fully masked. The partial unique index is the concurrent priority arbiter; an occupied enabled slot yields 409. Listing is bounded by the three enabled slots. Disabled history and policy replacement follow separately. Creation and its audit event commit atomically.

A policy can be disabled through an idempotent command and replaced by creating a fresh record in its now-vacant priority slot. Disabled records remain immutable except for the runtime's narrowly granted enabled column; the ordinary API never re-enables them. Historical masked listing uses bounded UUID keyset pages. Disabling writes exactly one audit event on the successful transition. Existing appointments retain historical policy references; new scheduling locks the enabled policy FOR SHARE, serializing with disabling. Eligibility submission must later revalidate the enabled status. No automatic reassignment of appointments.
