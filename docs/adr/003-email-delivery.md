# Verification email delivery

A small purpose-specific email boundary supports registration and invitations. Tests use an in-process mailbox with no HTTP endpoint and no network access. Local development sends only synthetic .invalid addresses to a loopback-bound Mailpit instance. Production requires an explicitly configured sender and API key and uses a fixed HTTPS Resend endpoint. Redirects are refused, requests are bounded by a timeout, and delivery failures never log recipients, tokens or credentials.

The adapter returns delivery status rather than throwing provider errors. The registration endpoint must keep its response generic regardless of delivery success or account existence. Invitation creation can return delivery status to an authorized administrator. The adapter does not guarantee delivery or retries; do not interpret a provider acceptance as inbox delivery. No public deployment or live provider validation has occurred.
