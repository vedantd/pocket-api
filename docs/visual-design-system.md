# ClearCheck visual design-system pass

## Gate and intent

Start visual implementation after the outstanding functional sprint PRs
(151 and 152) are merged and their combined CI is green. PR 150 is merged.
Do not add Stedi features or change API contracts in this pass. Keep the
workflow and permission behavior we just validated.

The supplied screenshot shows a browser-native select popup over the
verification worklist, with a heavy blue focus ring, OS-dependent menu
styling and an oversized control. This is a system-level visual problem,
not a request to remove focus indicators. Replace inconsistent controls
with a shared component language and test the open interaction states.

## Reference direction

- Silna (user-supplied screenshot): table-first request worklists, compact
  persistent sidebar, status tabs, restrained filters and contextual detail.
- [Linear interface redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)
  and [latest design refresh](https://linear.app/now/behind-the-latest-design-refresh):
  consistent chrome, alignment, hierarchy and useful information density.
- [shadcn/ui Select](https://ui.shadcn.com/docs/components/radix/select),
  [Radix Select](https://www.radix-ui.com/primitives/docs/components/select)
  and [shadcn data tables](https://ui.shadcn.com/docs/components/radix/data-table):
  reusable, accessible interaction components. Use licensed open-source
  primitives, not a copy of a proprietary application or branding.

## Visual direction

A calm desktop-first healthcare operations product. Warm-neutral shell,
white work surface, near-black text, muted secondary text, single restrained
indigo accent, accessible semantic colors for outcomes. No decorative gradients,
overlarge headlines, gratuitous cards or generic all-caps section eyebrows.
Use a deliberately selected, locally available/system font with strong numeral
legibility; no external font tracking. Align text, icons and controls on a
consistent grid. Compact 36px standard controls, 32px compact toolbar controls,
minimum 44px touch targets where needed. Establish 4/8px spacing tokens,
6–8px control radius, consistent panel radius and subtle elevation reserved
for overlays. Verify actual contrast, not merely color token names.

## Implementation slices

### DS-01 — interaction primitives and reference worklist

- Choose an established accessible select primitive (Radix or equivalent);
  pin dependency versions and commit a reproducible lockfile. Avoid a global
  Tailwind migration just to style a single component.
- Build shared button variants, input/field, select, status indicator and
  filter toolbar styles. Preserve native form submission names/values,
  required/disabled semantics, controlled and uncontrolled behavior.
- Select trigger has label/value, subtle chevron, consistent focus treatment.
  Open menu has anchored placement, selected checkmark, hover/keyboard
  highlight, scrolling, viewport collision handling and Escape/focus return.
  Test inside the existing native modal: portal container must be inside
  the active dialog or change dialog primitive deliberately.
- Replace verification worklist Search by and Type selects first. Remove
  fixed five-column grid that reserves space for absent fields. Use a compact,
  responsive toolbar; keep search terms in POST body and never URL.
- Capture real populated and empty worklist screenshots, menu open and
  focused states, desktop 1440x900 and mobile 390x844.

### DS-02 — workspace and data presentation

- Refine shell alignment, active navigation, breadcrumbs, clinic switcher,
  icons, heading rhythm and action placement. No fake navigation items.
- Unify tables: row heights, header, hover/focus, status badges, pagination,
  useful empty/loading/error states. Move redundant technical metadata to
  secondary detail. Preserve actual results and coverage uncertainty.
- Redesign verification result hierarchy, patient profile and Today preview
  using same tokens. No fabricated benefits or operational metrics.

### DS-03 — all forms and overlays

- Migrate visible selects throughout clinic switcher, insurance, patient
  workflow, verification, scheduling, settings and team. Use a searchable
  combobox for long catalogs only where needed. Preserve provider allowlist.
- Consistent dialogs/drawers, form field spacing and validation, fixed action
  areas without obscuring inputs, success feedback and focus restoration.
- Retain keyboard and native date/time functionality; improve presentation
  without replacing it with an untested calendar widget. Verify native
  fieldset disabling also disables custom interactive controls.

### DS-04 — release review

- Inventory all visible selects; no browser-native popup for desktop
  single-choice app menus after migration (hidden form integration and
  explicit documented platform-specific exceptions allowed).
- Keyboard tests: Tab, Enter/Space, arrows, typeahead, Escape, selection,
  disabled state, required validation, submitted FormData, nested dialogs.
- Browser screenshots: sign-in, worklist populated/empty, open select,
  patient profile, insurance, new check, result, appointments, team, Today;
  desktop and mobile. Inspect actual screenshots and record fixes.
- Preserve RBAC, tenant isolation, idempotency and live Google sign-in.
  Require quality and full harness gates on final integrated commit, plus
  local user acceptance before resuming provider work.

This is a visual direction and implementation specification, not a claim
that the redesign is already implemented.
