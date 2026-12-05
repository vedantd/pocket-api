# Combined sandbox lifecycle regression

CC-HEALTHIE-STEDI-001 runs the actual tenant transaction, mapping confirmation,
bounded synchronization, automatic queue, restricted worker, sandbox adapter,
coverage normalization and authenticated verification detail in a disposable
PostgreSQL environment. Provider transports are injected; there are no external
requests. Each source replay must reuse its durable queue entry. Explicit
bounded active evidence completes a check; a transport failure leaves it in
NEEDS_REVIEW without evidence. The test asserts tenant denial, no duplicate
provider dispatch, no raw response in detail, and two queue audit events.

This is an offline integration scenario, not evidence of successful
authenticated clinical reads or dated payer acceptance. Keep the local combined
flag disabled until both live checkpoints are verified.
