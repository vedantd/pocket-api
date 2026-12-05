# Membership authorization

Permissions are derived from current database memberships rather than embedded in session tokens. Unknown roles and absent permissions fail closed. The route guard is an early check, not a transaction-level guarantee.

Renaming a clinic locks the organization then rechecks and locks the actor membership within the transaction. Team administration uses the same lock order. The regression test commits a downgrade after the guard succeeds and verifies the mutation is rejected. Clinical row-level isolation follows separately.

The organization lock uses FOR NO KEY UPDATE: it serializes team changes while remaining compatible with foreign-key KEY SHARE locks. FOR UPDATE would create a potential lock inversion when a clinical transaction holds a membership lock and inserts a child referencing the organization while a team mutation holds the organization lock and waits on that membership.
