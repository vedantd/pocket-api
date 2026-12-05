# Invitation redemption

Owners can invite administrators, staff and viewers. Administrators cannot invite administrators or owners. A random 256-bit token is stored only as a digest; redemption requires a signed-in verified matching email, consumes the token once and never upgrades an existing member. The organization lock serializes team mutations.

Invitation creation is limited to 50 per clinic per day, 100 per creator per day, and three per recipient per hour across clinics. Advisory locks are acquired after the organization lock, creator before recipient, so concurrent requests cannot bypass these rolling caps. Hash collisions serialize unrelated requests without weakening the caps. These are provisional synthetic-demo abuse limits, not business pricing rules.

Mail runs after commit and failure does not roll back the invitation. Provider acceptance is not proof of inbox delivery. Resending supersedes earlier outstanding tokens. Scheduled retention and global edge-abuse controls remain deployment prerequisites.
