# Private synthetic cloud runtime

The cloud demo uses NODE_ENV=production and CLEARCHECK_SYNTHETIC_CLOUD=true, not a development-mode workaround. API startup retains restricted database role checks, TLS hostname verification, secure cookies and exact HTTPS origin checks. Workers require mock provider selection and TLS. The dedicated DB must be named clearcheck_demo; this is a guardrail, not proof of data provenance.

Configure separate API and worker DB URLs with sslmode=verify-full and a trusted CA. Mail is limited to .invalid recipients via http://mailpit:8025, a private cluster service. Google OAuth, Resend and Stedi credentials are forbidden in this mode. Local development and the local Stedi sandbox remain unchanged. Never enable SMTP relay on Mailpit.

Deployment prerequisites: private operator-only access to the app and mailbox, network egress restrictions, isolated database and secrets, synthetic fixtures only, and an explicit synthetic-data banner. Do not expose Mailpit or registration to the public internet. Application configuration does not prevent an operator from entering real clinical data; do not use any. This is not a production healthcare or HIPAA-compliant environment.

The runtime flag does not provision infrastructure. Local Kubernetes CI can continue using development mode inside its disposable network until a TLS-backed cloud test is available.
