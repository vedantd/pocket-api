# Healthie synchronization controls

The registered connection card displays a separate readiness check and manual
sync action. Both use the same-origin API and accept no caller-supplied
credentials, external identifiers or appointment windows. The controls remain
disabled until the server reports READY. Absent sync endpoints are displayed
as disabled.

The UI reports confirmed imports, new appointments, review count and
unconfirmed remainder on interruption. Invalid or inconsistent counts are
rejected. It never reports live eligibility: the current automatic queue
uses mock coverage. A mutation with uncertain outcome requires explicit
readiness refresh; no automatic retry. Links open the clinic appointments
and eligibility workspaces. They do not imply a filtered import history.

This PR is stacked on the integration settings workspace. It requires that
parent to merge first. Clinical synchronization also depends on the separately
gated local sync API. Contract tests are offline; browser acceptance and live
clinical checkpoint remain outstanding.
