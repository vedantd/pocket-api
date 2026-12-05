# Membership authorization

Permissions are derived from current database memberships rather than embedded in session tokens. Unknown roles and absent permissions fail closed. The route guard is an early check, not a transaction-level guarantee.

Renaming a clinic locks the organization then rechecks and locks the actor membership within the transaction. Team administration uses the same lock order. The regression test commits a downgrade after the guard succeeds and verifies the mutation is rejected. Clinical row-level isolation follows separately.
