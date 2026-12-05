# Opt-in local Healthie synchronization API

The connection API now includes GET and POST at
/v1/organizations/:organizationId/ehr/healthie/sync. GET returns only
READY, DISABLED or UNAVAILABLE. POST accepts an empty object and never
accepts a patient ID, credential reference, URL, or appointment window
from the browser. Both routes require clinic-owner authorization. The
server checks the registered connection, approved synthetic patient and
fixed UTC window before calling the existing bounded sync command.

The separate HEALTHIE_LOCAL_SYNC_ENABLED flag defaults to false. Do not
enable it before the authorized live clinical-read checkpoint succeeds.
The window is fixed by the operator through HEALTHIE_LOCAL_SYNC_START
and HEALTHIE_LOCAL_SYNC_END (UTC seconds, at most 31 days); the launcher
forwards these and the synthetic approval variables only to the local API.

The sync command still supports mapped mock eligibility only. It returns
aggregate completed, interrupted or review results, with no clinical
payload. A process-local single-flight guard and 60-second cooldown limit
manual dispatch; neither is a durable or distributed scheduler. No
automatic polling, webhook, live Stedi dispatch or production activation
is included. The existing database harness tests the internal command
with synthetic responses. New unit tests verify disabled and unapproved
requests stop before the command. No live call is triggered by this PR.
