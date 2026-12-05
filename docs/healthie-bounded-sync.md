# Bounded Healthie synchronization

The internal sync command combines the existing tenant-scoped connection,
approved synthetic patient, bounded clinical reader and atomic import/queue.
The caller supplies a local connection ID and a UTC appointment window;
the external organization is read from the registered binding and the
patient approval is server-side configuration. No arbitrary patient lookup.

Both eligibility and clinical permissions are required before I/O. The
reader must return a complete batch before writes begin. Each supported
appointment is imported in its own transaction with a durable mock
verification; unknown mappings and unsupported visits remain review items.
A later failure can leave earlier visits committed. The summary reports
confirmed counts and INTERRUPTED, not a claim of all-or-nothing batch
atomicity. Exact replay preserves the existing verification ID.

Disposable PostgreSQL integration tests inject synthetic Healthie responses
to cover invalid fixture preflight, incomplete pages with no writes,
one successful import plus one unmapped appointment, and idempotent replay.

This command is internal and mock-eligibility only. No HTTP endpoint, live
Stedi dispatch, polling, webhook, production credentials or live test is
introduced. Existing mappings must be configured by a trusted operator.
The real sandbox patient with UHC insurance is not a mock payer fixture;
its eligibility needs an explicit Stedi mapping and a validated provider
contract. Do not change patient data or report mock coverage as real coverage.
