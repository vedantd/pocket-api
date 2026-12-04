# ADR 001: Versioned scrypt password hashes

## Context
ClearCheck uses self-managed opaque sessions and must never persist plaintext passwords.

## Decision
Use Node's asynchronous scrypt implementation with unique random salts, 64-byte derived keys, and versioned encoding. Adopt the N=32768, r=8, p=3 profile; compare derived keys using constant-time equality. Normalize email addresses for account identity and enforce uniqueness in PostgreSQL.

## Alternatives
Argon2id is a strong alternative but requires another dependency in this runtime. Bcrypt has a password input length limitation. Managed identity would reduce authentication implementation scope but is not selected for this synthetic demo.

## Consequences
Password operations consume CPU and memory; throttling and concurrency limits are required before public exposure. A versioned hash permits future upgrades. Email registration conflicts are observable in this draft; anti-enumeration behavior must be reviewed before deployment. This is not a compliance claim.
