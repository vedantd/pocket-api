# Integration interaction regression

The browser harness exercises the real authenticated Next.js workspace,
real default-disabled API behavior, and simulated integration responses
at the browser boundary. No live credentials or external requests are used.

A parent status refresh previously unmounted the registered sync controls,
which could discard a partial result or interrupt the client's observation
of an in-flight mutation. Refresh is now disabled during sync and a registered
child remains mounted during status refresh. The child blocks dispatch while
the parent is refreshing. A lost response still means unknown outcome, not
a failed or successful import.

The regression checks registration, duplicate submission prevention,
interrupted results, preserved result during parent refresh, explicit
readiness before retry, transport failure, and clinic-scoped navigation.
Browser mocks prove interaction semantics, not real provider behavior.
Real clinical-read and worker persistence checkpoints remain separate.
