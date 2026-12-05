# Healthie to Stedi synthetic queue boundary

The trusted internal import command now accepts an explicit opt-in for
Stedi-mapped visits. This path is disabled by default and requires a
verification writer. The same exact synthetic UHC identity predicate is
shared with the sandbox worker. Before queueing, the API checks the
published synthetic clinic NPI, patient/subscriber, policy, immutable
source links and source revisions. A mismatch rolls back the clinical
import and request. No fabricated mock result is permitted for this payer.

The database integration test covers default-disabled behavior, unapproved
member rejection, rollback on wrong NPI, exact concurrent replay and
the persisted Stedi payer snapshot. It uses no provider transport.

This is not activation of Stedi dispatch from the Healthie application:
the sync service does not pass the opt-in yet. Live dated coverage,
approved Healthie reads and explicit mappings must be validated before
wiring that flag. The worker itself remains test-key and fixture gated.
No benefits expansion, production activation, extra live calls or
credential changes are introduced.
