# ClearCheck visual system

## Product direction

Design for front-desk rehabilitation staff who need to find a patient,
confirm coverage, understand benefits and identify exceptions quickly.
Public references reviewed: Prompt Health (operations dashboard and clinic
navigation), SPRY (eligibility and authorization summaries), Silna (care
readiness and exception-focused work). Pocket's public product positioning
informs the workflow, not the branding.

References:
- https://www.prompthealth.com/products/emr
- https://www.spryhealth.ai/eligibility-check
- https://www.silnahealth.com/insurance-verification/patient/
- https://letspocket.com/

Do not copy competitor logos, colors, screenshots or proprietary UI. Use
original slate/cobalt identity; green, amber and red are reserved for
meaningful clinical statuses, with visible status text.

## System

Shared semantic tokens in globals.css: ink, muted, canvas, surface, line,
accent, focus, danger, radius and shadow. System font stack avoids a new
download or font dependency. Existing workspace and patient styles own
domain-specific layouts. Keep business components and data access unchanged.

Use compact controls with visible keyboard focus; never rely on color alone.
Let tables scroll within their own container on narrow screens. Avoid
decorative charts or fabricated metrics. Clearly mark the synthetic demo.

## Redesign sequence

1. Visual tokens, entry experience, shared controls, tables and status pills.
2. Application shell, consistent brand mark, navigation and responsive layout.
3. Verification queue, benefit evidence and exception-focused details.
4. Patient, policy, appointment, team and audit screens.
5. Browser visual, accessibility and interaction regression review.

Do not add a component library unless a demonstrated need justifies its
dependency and maintenance cost. Preserve existing authorization,
idempotency, network requests, form names and workflow semantics. Validate
on real browser data before claiming visual completion.
