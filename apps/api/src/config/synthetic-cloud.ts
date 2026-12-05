// Explicit opt-in; production security checks still apply. This is not
// proof that a database contains only synthetic records.
export function readSyntheticCloud(env: NodeJS.ProcessEnv): boolean {
  const value = env.CLEARCHECK_SYNTHETIC_CLOUD;
  if (value === undefined || value === "false") return false;
  if (value !== "true" || env.NODE_ENV !== "production") {
    throw new Error("Synthetic cloud requires explicit production mode");
  }
  if (
    env.STEDI_API_KEY ||
    env.STEDI_SANDBOX_CONFIRMED ||
    env.RESEND_API_KEY ||
    env.EMAIL_FROM ||
    env.GOOGLE_CLIENT_ID ||
    env.GOOGLE_CLIENT_SECRET
  ) {
    throw new Error("External credentials are forbidden in synthetic cloud");
  }
  return true;
}

export function assertSyntheticDatabase(url: string): void {
  if (new URL(url).pathname !== "/clearcheck_demo") {
    throw new Error("Synthetic cloud requires a dedicated clearcheck_demo DB");
  }
}
