# Appointment context

Appointments support eligibility rather than resource calendars or an EHR scheduling system. PT, OT and ST are internal service codes, not assumed Stedi service-type codes. Each visit references a patient and one selected insurance policy; a composite foreign key prevents a policy for a different patient or clinic.

The scheduled instant is timestamptz, the visit timezone is explicit, and the service date is a local calendar date checked against the instant and timezone by PostgreSQL. UTC midnight is not the service-date boundary. The API will require an explicit-offset timestamp and supported named timezone; provider mappings are separate. Past dates may be stored for historical verification. No worker grants, rescheduling, cancellation or provider calls are introduced here.

The API will recheck an enabled policy before scheduling and append an event in the same transaction. Actual restricted-login tests exercise the real table, tenant/patient/policy mismatch, local date integrity and missing context. Synthetic data only.

HTTP create/detail/list routes preserve the instant as UTC and compute the visit's local service date using PostgreSQL's timezone catalog. The offset in the input defines the instant independently of the named visit zone, allowing UTC inputs and unambiguous DST overlaps. Listing uses a 50-item chronological keyset ordered by instant and UUID, with a tenant-scoped cursor; unknown cursors return an empty page. Snapshot pagination and mutable schedule semantics are deferred. Atomic audit attribution is required on creation. Policy disabling must later serialize with appointment creation before it is exposed.
