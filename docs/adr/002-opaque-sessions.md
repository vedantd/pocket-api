# ADR 002: Opaque server-side sessions and same-origin requests

## Decision
Generate 256-bit random browser session tokens and store only SHA-256 digests in PostgreSQL. Enforce expiration and revocation on every authenticated request. Production cookies are Secure, HttpOnly, SameSite=Strict, Path=/, with a __Host- prefix. All unsafe HTTP methods require the exact configured application origin; the frontend will use a same-origin gateway. Authentication requests use atomic PostgreSQL fixed-window counters shared across API instances.

## Alternatives
JWTs simplify distributed token verification but make immediate revocation more complicated. A separate rate-limit service is unnecessary for this initial architecture.

## Consequences and limits
Sessions and throttle counters require retention jobs before deployment. The fixed window allows bursts across minute boundaries and IP-only throttling is not sufficient against distributed abuse. The default does not trust proxy headers; configure a trusted ingress and edge rate limiting before public deployment. Login responses do not distinguish absent accounts and invalid passwords. Registration duplicate conflicts remain observable. Do not deploy real patient data.
