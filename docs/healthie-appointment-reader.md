# Healthie appointment discovery (sandbox only)

The pinned 2025-11-30 API documents appointments as a paginated connection,
with nodes and page_info. The reader verifies the authenticated organization,
then requests one 25-item page for an operator-selected synthetic patient,
bounded to 31 days. It requests all appointment statuses and preserves raw
status and source update timestamps. Group appointments, cross-organization
or cross-patient records, duplicate IDs and non-advancing cursors fail closed.

- [appointments query](https://docs.gethealthie.com/reference/2025-11-30/queries/appointments)
- [Appointment](https://docs.gethealthie.com/reference/2025-11-30/objects/appointment)
- [PageInfo](https://docs.gethealthie.com/reference/2025-11-30/objects/pageinfo)

The reader is internal-only and not reachable through HTTP or a scheduler.
The expected organization and synthetic patient must be established by a
trusted operator. No actual sandbox response has been captured, and no
clinical writes or eligibility submissions are performed.
