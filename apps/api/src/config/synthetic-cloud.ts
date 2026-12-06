// Explicit opt-in; production security checks still apply. This is not
// proof that a database contains only synthetic records.
export function readSyntheticCloud(
  env: NodeJS.ProcessEnv,
  apiReviewerMode = false,
): boolean {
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
    (!apiReviewerMode &&
      (env.GOOGLE_CLIENT_ID ||
        env.GOOGLE_CLIENT_SECRET ||
        (env.CLEARCHECK_REVIEWER_GOOGLE !== undefined &&
          env.CLEARCHECK_REVIEWER_GOOGLE !== "false") ||
        env.CLEARCHECK_REVIEWER_EMAILS))
  ) {
    throw new Error("External credentials are forbidden in synthetic cloud");
  }
  return true;
}

// API-only, explicit reviewer mode. Identity allowlists are never sent to
// the browser. The worker continues to reject all OAuth credentials.
export function readReviewerEmails(
  env: NodeJS.ProcessEnv,
): readonly string[] | undefined {
  const enabled = env.CLEARCHECK_REVIEWER_GOOGLE;
  if (enabled === undefined || enabled === "false") {
    if (env.CLEARCHECK_REVIEWER_EMAILS) {
      throw new Error("Reviewer email list requires explicit reviewer mode");
    }
    return undefined;
  }
  if (
    enabled !== "true" ||
    env.NODE_ENV !== "production" ||
    env.CLEARCHECK_SYNTHETIC_CLOUD !== "true" ||
    !env.GOOGLE_CLIENT_ID ||
    !env.GOOGLE_CLIENT_SECRET
  ) {
    throw new Error("Reviewer Google requires isolated synthetic cloud API");
  }
  const emails = (env.CLEARCHECK_REVIEWER_EMAILS ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase());
  if (
    emails.length > 20 ||
    new Set(emails).size !== emails.length ||
    emails.some(
      (email) =>
        email.length > 254 ||
        !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email),
    )
  ) {
    throw new Error("Explicit bounded reviewer email allowlist required");
  }
  return Object.freeze(emails);
}

export function assertSyntheticDatabase(url: string): void {
  if (new URL(url).pathname !== "/clearcheck_demo") {
    throw new Error("Synthetic cloud requires a dedicated clearcheck_demo DB");
  }
}
