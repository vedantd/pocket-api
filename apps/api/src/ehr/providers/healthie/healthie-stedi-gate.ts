// Explicit operator attestation after both provider acceptance checkpoints.
// No Stedi credential is required or read by the API process.
export function allowHealthieStediSandbox(env: NodeJS.ProcessEnv): boolean {
  return (
    env.NODE_ENV === "development" &&
    env.HEALTHIE_LOCAL_HTTP_ENABLED === "true" &&
    env.HEALTHIE_LOCAL_SYNC_ENABLED === "true" &&
    env.HEALTHIE_SANDBOX_CONFIRMED === "true" &&
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED === "true" &&
    env.HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED === "true" &&
    env.COVERAGE_PROVIDER === "stedi-sandbox" &&
    env.STEDI_SANDBOX_CONFIRMED === "true"
  );
}
