# Tenant transaction boundary

Clinical data access uses TenantDatabase.run(actorId, organizationId, permission, operation). The checked-out client revalidates the membership under FOR SHARE, sets the organization context with transaction-local set_config and executes the operation in that same transaction. Context cannot survive commit or rollback. All clinical tables must use FORCE ROW LEVEL SECURITY with matching USING/WITH CHECK policies and composite tenant foreign keys.

The regression tests use an actual restricted login and disposable analogue tables, not real clinical tables. The tenant setting protects against accidental unscoped queries, not arbitrary SQL execution. The application must continue to use parameterized queries and server-derived actor identifiers. The runtime role can access identity tables for authentication and membership lookup; those tables are not claimed to be RLS-protected.

Worker access and actual patient/policy/appointment policies follow in feature-specific migrations. A separate concurrency regression will verify membership downgrade blocking with two independent connections.
