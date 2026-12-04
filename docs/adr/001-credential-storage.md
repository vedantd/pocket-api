# Credential storage and bounded password derivation

Account identifiers are normalized, unique emails. Passwords are never stored in plaintext; the versioned scrypt encoding uses a random salt and constant-time comparison. The process admits at most three concurrent derivations, rejecting additional work instead of filling the libuv queue indefinitely. Shared per-IP and per-account limits will complement this process-local resource bound at the authentication boundary.

The schema records email verification explicitly. No enrollment or login HTTP route exists in this increment. The subsequent registration flow must prove possession before selecting a password and creating a verified user; login must reject unverified rows. The nullable verification field allows explicit rejection tests without granting legacy accounts trust.

Synthetic data only. Do not treat password hashing as a complete abuse-prevention or compliance solution.
