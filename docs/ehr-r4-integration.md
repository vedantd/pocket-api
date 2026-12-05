# EHR integration: FHIR R4 normalization boundary

The first adapter is offline and synthetic-only. It maps a selected Patient,
Coverage and Appointment into a candidate visit. It performs no network
requests, writes no database records and cannot initiate eligibility checks.
READY means importable shape, not insurance coverage or patient eligibility.

## Scope and sources

- [FHIR R4 Patient](https://hl7.org/fhir/R4/patient.html)
- [FHIR R4 Coverage](https://www.hl7.org/fhir/R4/coverage.html)
- [FHIR R4 Appointment](https://hl7.org/fhir/R4/appointment.html)
- [SMART Health IT sandbox documentation](https://docs.smarthealthit.org/)

One active self-subscriber policy, one booked appointment and explicit local
payer and service mappings are supported. Uncertain data returns a bounded
review reason without raw external data in the error. Partial birth dates,
multiple official names, unsupported dependent identities, unknown payers,
unmapped service types and mismatched patient references require review.
The appointment must specify an offset and the clinic time zone is configured
explicitly; it is never inferred from a numeric offset.

The sample service coding system is a synthetic fixture, not an HL7 standard
code set. Coverage.subscriberId is used only for the self-subscriber fixture.
The adapter explicitly rejects policy periods, class/group identifiers and
resource-level modifier extensions rather than dropping their semantics.
Future slices may support these fields only after preserving and validating
their meaning. External resource IDs are not internal UUIDs.

## Next implementation slices

1. Persist source connections and external identity mappings under tenant RLS.
   Unique keys include organization, connection, resource type and external ID.
2. Implement transactional import/reconciliation, with idempotent replay,
   revision conflicts, cancellation handling and audit events. Never match
   patients by name alone. Do not silently overwrite a manually edited policy.
3. Add a read-only synthetic FHIR sandbox transport and explicit resource
   selection. Use configured allowlisted HTTPS origins, bounded pagination,
   timeouts and response sizes; never follow arbitrary reference URLs.
4. Schedule checks only for eligible imported appointments and supported
   mock or Stedi fixtures using a durable unique scheduling key. Keep
   provider uncertainty distinct from inactive coverage.
5. Validate tenant isolation, retry behavior and end-to-end synthetic flows
   in disposable PostgreSQL and the browser harness.

No production EHR credentials, live patient data, automatic write-back or
external provider requests are in scope for this slice.
