# Historical eligibility context

The release review found that completed results could still display as active
after a local appointment was changed or cancelled, or its policy disabled.
The worklist previously warned about patient revision changes only.

List and detail now derive a read-time contextCurrent flag from the tenant's
current patient revision, policy enabled state, and linked appointment revision,
status and identity. The UI labels completed results with changed local context
as historical and uses neutral styling. Original coverage and evidence remain
immutable and visible as historical records; CSV includes a separate local
context at export column. Metrics continue to count historical requests,
not unique currently eligible patients.

This does not prevent a previously queued immutable snapshot from being
dispatched, and cannot detect source-side changes not yet reconciled. Source
reconciliation and pre-dispatch staleness policy require separate work.
