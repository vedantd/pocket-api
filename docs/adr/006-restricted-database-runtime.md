# Restricted PostgreSQL runtime

Migrations run with schema ownership and role-provisioning authority; application logins inherit clearcheck_api without owning application objects or having superuser, BYPASSRLS, role creation or schema creation rights. Worker privileges remain absent until required. Production startup checks these constraints and fails closed.

Runtime logins are provisioned outside migrations. Credential hashes cannot be updated by the API role. The workspace quota uses a transaction-scoped advisory lock so no credential UPDATE grant is needed. A hash collision would serialize unrelated creators but cannot weaken the quota.

Real-login integration tests prove the existing HTTP flows work using actual inherited grants, not merely SET ROLE on an owner connection. Identity and membership tables are not RLS-protected; clinical tables use a later tenant-boundary migration. These grants are not protection against arbitrary SQL execution by the API. No production database has been provisioned.
