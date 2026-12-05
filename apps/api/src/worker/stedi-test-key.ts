// Sandbox-only gate. Stedi's published SDK example requires test_ keys.
// Operator sandbox attestation is still required at the runtime entrypoint.
export function isStediTestKey(value: unknown): value is string {
  return (
    typeof value === "string" && /^test_[A-Za-z0-9._-]{1,251}$/.test(value)
  );
}
