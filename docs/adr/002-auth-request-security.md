# Authentication request security

Browser mutations require the exact configured application origin. Production origin must use HTTPS. Proxy trust is opt-in and restricted to explicit gateway addresses; ingress must overwrite forwarding headers. The browser session contract uses a host-only Secure HttpOnly SameSite=Strict cookie in production.

PostgreSQL fixed-window counters serialize admission across API instances. Separate IP and normalized-account scopes are used before expensive password work; registration uses an additional per-address mail limit. Counters saturate rather than growing indefinitely in value. Callers must normalize account identifiers before passing them to the limiter. SHA-256 digests are pseudonymous, not anonymous.

Fixed windows allow bursts at boundaries, and an account-specific limit can be abused to temporarily deny legitimate login. These are deliberate demo trade-offs, not comprehensive distributed abuse protection. Retention cleanup and edge rate controls must be implemented before public deployment. No authentication endpoints are exposed in this increment.
