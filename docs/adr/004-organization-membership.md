# Clinic workspace membership

A clinic and its initial owner membership are created atomically. All access derives from current memberships, not client-supplied tenant or role claims. The NPI is a ten-digit identifier; registry verification is not implemented.

A creator may create at most ten surviving clinics in this synthetic demo. A stable creator reference and a transaction-scoped per-account advisory lock make this quota independent of membership changes and concurrent requests. This is a resource guard, not business entitlement or production billing policy. The listing is bounded to 200 memberships; pagination follows as needed. Tenant-specific authorization and database row isolation are separate increments.
