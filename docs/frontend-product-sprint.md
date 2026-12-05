# Frontend product sprint — clinic front office

## Goal

Turn ClearCheck from an API-driven demo into a coherent, desktop-first
eligibility workspace. The main persona is a rehab clinic front-office
coordinator registering patients, checking coverage before visits, scheduling
PT/OT/ST appointments, and resolving exceptions. Existing authorization and
data integrity must remain intact. Synthetic data only.

No new Stedi benefits, dependent verification, retry scheduling, production
deployment, claims, clinical documentation, or EHR integration during this sprint.
Fix the experience before expanding functionality. Do not claim real coverage
or care readiness solely from an eligibility response.

## Current source audit

- clinic-shell: local view state, no durable navigation or drill-down routes.
- session-workspace: extra clinic selection/open steps and settings loses context.
- patient-workspace: record view always mounts a correction form; technical
  revision column; create closes but record detail and list coexist.
- policy-workspace: mock-only member selector and hardcoded payer, despite
  PolicyInput supporting payer ID/name, group number and dependent demographics.
- patient-checks: verification and scheduling forms compete for attention.
- verification-workspace: no direct new-check action; worklist requires refresh.
- verification-submit: accepted submission leaves reusable form visible; unknown
  outcome preserves exact idempotency key (must retain this safety property).
- appointment-workspace: schedule entry is buried; appointment rows lack
  patient display name in existing list contract.
- appointment-form: asks staff for UTC rather than clinic-local time.
- verification-detail: useful pending polling already exists; retain it, improve
  hierarchy, refresh behavior and plain-language follow-up.

## Information architecture

Workspace shell with clinic switcher, Today, Patients, Appointments,
Verifications; Settings groups clinic management, team, audit and account
security according to existing permissions. New verification is the primary
global action for authorized users. Intake available from Today/Patients.
Use route segments containing opaque IDs and safe filter enums, not names,
member IDs, DOB, tokens or search text. Browser back/forward and reload
preserve valid route; validate membership and role before loading tenant data.
Do not retain patient data across clinic changes, logout or denied access.

Today is operational, not an executive KPI dashboard: visits today and
upcoming, outstanding coverage checks and exceptions. Counts must come from
existing authoritative queries or narrowly scoped tenant-authorized summary
APIs; no guessed totals from paginated rows. Distinguish missing/unknown
coverage, pending checks, inactive coverage, and confirmed active coverage.
Do not infer appointment readiness from a check with mismatched service date,
policy or patient revision.

## Design reference: Silna screen recording and navigation screenshot

The supplied 28-second product recording and sidebar/worklist screenshot are
the visual reference, not a feature checklist or a request to reproduce Silna's
branding. The reference shows a restrained, light desktop workspace with a
compact/collapsible sidebar, nested request categories, breadcrumbs, status
tabs, inline filter chips, searchable data tables, contextual creation
overlays, staged processing feedback, focused detail views with tabs, and
a clear completion summary. Adopt these patterns using ClearCheck's own
identity and only supported functionality.

### Shell and worklists

- Left sidebar: Today / Needs attention, Requests (expandable: Eligibility
  checks, Benefit checks), Patients, Appointments, Settings. Keep audit/team
  under Settings. Do not add nonfunctional Prior Auths, Invoices, Developer,
  Reporting, or Payer Discovery entries simply because they appear in Silna.
- Account/clinic controls at bottom or compact top switcher; icon-only collapsed
  navigation retains accessible names/tooltips. Persistent active selection,
  neutral background, subtle borders, restrained accent and clear breadcrumbs.
- Main workspace prioritizes the table, not a wall of cards. Compact header
  with one primary action aligned right, status tabs (All, In progress,
  Needs review, Completed, Failed), filter chips and search above rows.
  Tabs and counts reflect real supported status filters; pending groups can
  require an additive server filter rather than combining paginated results.
- Table columns follow the staff's task: patient, payer, service date, outcome,
  requested date; location/priority where useful. Muted header, comfortable
  row height, subtle separators, aligned pagination, status chips with text.
  Clicking a row opens its contextual detail and return preserves filters.
  No patient names/member IDs/DOB in route URLs.

### Focused actions and completion

- New patient and new verification open a focused dialog or side drawer, not
  an always-visible form below the table. Keep the underlying worklist
  recognizable; close/cancel restores focus and state. Complex intake may use
  a dedicated route. Only show actionable steps and avoid nested dialogs.
- The reference's Create Patient progress sequence (uploading, scanning,
  extracting, verifying) is inspiration for truthful step feedback. Our
  manual intake should show only actual stages: saving patient, saving
  insurance, submitting check, waiting for provider, result. No simulated
  OCR, document upload, or fake progress.
- Patient detail has a compact identity header and tabs such as Overview,
  Insurance, Visits, Verification history. Read-only first; Edit opens
  explicit form. Request detail has status, coverage evidence and follow-up
  in a readable report-like layout, with history when available.
- On confirmed success, replace the mutation form with a clear completion
  summary and next action. The reference's authorization-approved modal
  inspires the presentation only; our result must say submitted, active,
  inactive, or needs review according to actual evidence, never approved.
- The reference includes a benefits PDF preview and a treatment-plan
  split view. Use report-like typography for normalized coverage/benefits;
  document extraction, PDF generation, clinical coding and authorization
  workflows are outside this sprint.

### Visual acceptance

Review actual browser screenshots for each PR at a typical desktop width
and narrow viewport. Compare table density, hierarchy, controls, spacing,
sidebar, drawer transitions, focus, status labels and success states against
this reference. Use no copied logo, proprietary patient examples, fabricated
data, or decorative charts. Preserve real loading and error semantics.
This reference refines FE-01, FE-02, FE-03, FE-04, and FE-07 rather than
expanding the backend scope.

## PR sequence

FE-01 — Shell and navigation
- Shared layout, route-based navigation, breadcrumbs, responsive sidebar,
  correct clinic context, settings grouped separately.
- One membership opens its workspace directly; multiple memberships select
  clinic; new account shows onboarding.
- Preserve existing auth/RBAC, links, browser back and focus. Route params
  are untrusted; server remains authoritative.

FE-02 — Patient directory and editing
- Clear search, empty states, Add patient action, focused create form.
- Patient profile is read-only by default; Edit opens focused form.
- Save success closes form, updates profile and list, shows accessible feedback;
  cancel restores original record. Conflict retains input and offers reload.
- Preserve directory filter and scroll on return. No revision as main column.

FE-03 — Insurance intake and sandbox fixture
- Payer selection (curated verified demo catalog; manual ID/name if supported),
  member ID, optional group, priority and relationship; conditional subscriber
  details. Existing API masking remains intact.
- Add a dev-only Load Stedi demo scenario affordance using the exact allowlisted
  fixture; no auto-submission or secret exposure. Clearly label test data.
- Intake connects patient creation, policy creation and verification.
  Each successful step is persisted and resumable; partial success is honest.
- Unsupported dependent Stedi checks and Stedi benefits are disabled/explained;
  never substitute mock results for them. Keep mock cases available.

FE-04 — Verification workflow and outcomes
- Global New verification: select existing patient or create one, select active
  policy, choose service date and check type, show summary, submit once.
- After accepted submission, close form and open result; poll pending result
  and active worklist with cancellation/backoff, no page-wide reset.
- Preserve exact idempotency key and payload for ambiguous retry. Never claim
  success from network failure or automatically create a second request.
- Result summary: status, patient, payer, date, source, actionable next step;
  benefits grouped by metric/network/period. Unknown is not zero, not inactive,
  and not approval to treat. Show safe error details only; no raw provider body.

FE-05 — Appointment workflow
- Schedule from appointments or patient, contextual patient/policy selection,
  clinic-local datetime, explicit time zone with DST gap/overlap validation.
- Add narrowly scoped authorized patient summary/date filters to list API if
  necessary; no per-row N+1 lookups. Appointment result page and direct
  verification action with derived appointment context. Successful changes
  refresh schedule; cancel and reschedule are intentional actions.

FE-06 — Today and exception queue
- Staff sees today's visits, outstanding/needs-review checks and clear actions.
- Use server-derived status/date filters and real metrics; no unsupported
  clinical readiness claims or fake metrics. Enable drill-down to patient,
  appointment and verification, retaining return context.

FE-07 — Visual, accessibility and regression pass
- Consistent type scale, spacing, buttons, inputs, drawers/dialogs, empty/
  loading/error/success states, keyboard navigation, focus management,
  responsive tables and status indicators with text.
- Audit EVERY mutation screen including clinic, team, account and settings.
  Disable duplicate submit, distinguish confirmed/ambiguous outcomes, return
  to read state after success, preserve input on failure, handle cancellation.
- Real browser tests: intake through verification, edit/cancel/conflict,
  schedule/reschedule, direct navigation, role denial, tenant switching,
  session revocation, no horizontal overflow, no page errors.
- Inspect actual screenshots at desktop and mobile; report unresolved
  issues. Screenshot evidence uses synthetic records only.

## Acceptance criteria / release gate

A front-office user can complete intake -> insurance -> verification without
manual refresh or entering the same demographic twice. Existing patient
checks require only patient selection, policy/date selection and submit.
After every successful mutation, the next action is obvious and the old
Save action is gone. Errors retain input and indicate recovery. No fake
coverage, PHI in route/query/logs, provider secrets in the browser, weakening
of RLS/RBAC, or uncontrolled dispatch. All relevant unit, restricted Postgres
and Chromium workflows pass, plus manual live sandbox coverage smoke test.
Target: one coherent workflow per PR, preserve existing API contract unless
a small documented gap requires an additive endpoint.

## References

- Silna front-office workflow:
  https://www.silnahealth.com/insurance-verification/patient/
- Stedi manual eligibility:
  https://www.stedi.com/docs/healthcare/send-eligibility-checks-ui
- Nielsen Norman Group usability heuristics:
  https://www.nngroup.com/articles/ten-usability-heuristics/

This is a product hypothesis based on the current code and public workflows,
not a claim of direct user research with clinic staff. Validate with real
front-office feedback before any clinical release.
