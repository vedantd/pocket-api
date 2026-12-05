# Integration settings workspace

Clinic owners can access Settings > Integrations. Healthie status is loaded
through the same-origin API; absent opt-in routes are displayed as disabled.
The Connect action sends an empty JSON body, not an API key, external
organization ID or credential reference. Registered state describes a stored
connection, not current provider health. Uncertain submissions require a
status refresh before another attempt. No automatic retries or polling.

The Stedi card is informational only: provider selection remains server-side.
Clinical synchronization controls and live verification evidence are not yet
exposed. Non-owner deep links fall back to the existing verification workspace.
The settings route does not preserve record identifiers.

The frontend is compatible with main before the local Healthie API lands:
a missing route renders the disabled state. Contract tests exercise status
mapping, authorization errors and the credential-free connection request.
