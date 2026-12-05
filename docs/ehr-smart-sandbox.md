# SMART R4 sandbox read transport

The first network adapter targets the [SMART Health IT open R4 development
endpoint](https://docs.smarthealthit.org/) at
`https://r4.smarthealthit.org`. This is not a production EHR connection.

The adapter is internal-only and requires explicit operator attestation that
all three external IDs are independently verified synthetic fixtures on
that server. It issues three exact resource reads (Patient, Coverage and
Appointment), without authentication or query parameters. It cannot accept
a base URL, follow references or redirects, write resources, or send locally
stored identifiers. Each body is limited to 256 KiB, and the reads share
a ten-second deadline. Resource type and ID must match the request.
Errors expose bounded categories only.

The endpoint is public and writable by other parties. Its records are not
trusted merely because they are returned by the sandbox. This code is not
wired to an HTTP route, scheduler or database. A live demonstration needs
a verified synthetic patient, matching self-subscriber coverage and booked
appointment, plus explicit payer and service mappings. Availability of
that complete fixture has not been established. Do not guess identifiers,
search for real patients or use production records.

Next: add an operator-configured demo connection, verify the complete
fixture, normalize and import atomically, and validate the resulting
workflow in the disposable test environment. Use a controlled synthetic
FHIR server if the public sandbox cannot supply the required resources.
