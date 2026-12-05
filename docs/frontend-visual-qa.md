# Frontend visual acceptance

The visual redesign is not complete simply because TypeScript and CI pass.
Review the integrated commit in a running browser with synthetic data. Do
not run these checks against a shared production or real-patient instance.

## Setup and evidence

Use the local development setup described in the README. Record the exact
commit, browser version, viewport dimensions and OS. Capture screenshots
under the ignored `test-results/visual-review/` directory. Remove email
addresses other than synthetic ones, tokens and any non-synthetic data.
Do not include browser storage exports or unredacted network traces.

Use three viewports: 1440 x 900, 1024 x 768 and 390 x 844. At each size,
test keyboard-only operation, browser zoom at 200% and ordinary scrolling.
A screenshot of an empty application alone is not sufficient.

## Screen matrix

| Screen | Required states |
| --- | --- |
| Entry | Sign-in, registration, verification code, invalid credentials |
| Clinic selection | No clinics, one clinic, multiple clinics, invited member |
| Shell | Every permitted nav destination, long clinic name, long email |
| Verification queue | Empty, loading, populated, filtered, selected, error |
| Verification detail | Active, inactive, unknown, processing, needs review |
| Benefits | Available, missing, zero values, long labels, horizontal scroll |
| Patients | Empty, populated, search, create, correction, viewer |
| Insurance | No policies, enabled/disabled, priority conflict, confirmation |
| Clinical actions | No enabled policy, pending check, accepted, failure |
| Appointments | Scheduled, cancelled, reschedule, confirmation, timezone |
| Team | Owner, administrator, protected self, invitation feedback |
| Audit | User/system actions, full identifiers, UTC timestamps, empty |

## Acceptance criteria

- No horizontal document overflow. Wide tables may scroll inside their own
  region, but headers, controls and surrounding content must remain usable.
- Layout uses consistent surface, border, radius, typography and spacing.
- Primary actions stand out; destructive actions are differentiated and
  retain explicit confirmation. No fake controls or decorative metrics.
- Keyboard focus is always visible. New details have sensible focus and
  closing them does not strand a keyboard user.
- Accessible names are preserved and required inputs remain labeled.
- Status and role meaning must not depend on color alone.
- Verify readable contrast (WCAG AA target: 4.5:1 normal text, 3:1 large
  text and required non-text control boundaries). Report actual failures,
  not a blanket compliance claim.
- No console errors, hydration warnings or unexpected API requests.
- Layout changes must not alter permissions, payloads, tenant scope,
  idempotency keys, pagination, or polling behavior.
- Full identifiers, dates, normalized clinical units and missing/zero
  values remain distinguishable and accessible.
- Synthetic-data restrictions remain visible.

## Review report

For each failure, record the screen, role, synthetic state, viewport,
steps, expected/actual behavior, screenshot path, severity and proposed
smallest fix. Distinguish aesthetic defects from functional regressions.

Record untested states explicitly. Do not mark visual acceptance complete
without populated-state browser evidence.
