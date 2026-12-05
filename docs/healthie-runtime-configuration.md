# Healthie runtime configuration regression

The local launcher forwarded the combined sandbox flags, but the explicit
Nest provider allowlist omitted four of them. The gate therefore always
returned false in the actual application, even when isolated service tests
passed. The allowlist now passes the four nonsecret flags through while
keeping the Stedi API key worker-only. A regression inspects and invokes the
actual registered Nest provider factory, rather than supplying a constructed
environment directly to the service.

The existing local-only mount and all explicit attestations remain required.
This does not enable the sandbox or establish live provider acceptance.
