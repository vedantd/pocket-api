# Explicit local appointment hold resolution

Clinic owners can retire an appointment in needs_review from its detail
screen after explicit confirmation. The owner-only API reauthorizes inside
the write transaction, locks the row, compares the expected revision and
accepts only needs_review. It records local cancellation and increments
the revision; no Healthie mutation or automatic reactivation occurs.
A stale action or repeat returns conflict; history remains immutable.

This is a deliberately one-way local retirement, not reconciliation of
a changed time or insurance policy. A replacement visit must be created
explicitly after the operator verifies the source and clinical context.
The same external appointment link stays reserved, so synchronization
cannot silently recreate it. Patient/policy resolution remains separate.

Disposable regression covers foreign tenant refusal, stale revision,
successful retirement, repeated refusal, subsequent source replay, audit
and unchanged verification evidence.
