export function validateDatabaseUrl(url: string, production: boolean): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("DATABASE_URL must be a PostgreSQL URL");
  }
  if (
    !["postgresql:", "postgres:"].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.pathname.length < 2
  ) {
    throw new Error("DATABASE_URL must identify a PostgreSQL database");
  }
  if (production) {
    const modes = parsed.searchParams.getAll("sslmode");
    // Restrict connection-string TLS overrides. verify-full uses certificate
    // and hostname verification; trust private CAs through NODE_EXTRA_CA_CERTS.
    if (
      modes.length !== 1 ||
      modes[0] !== "verify-full" ||
      [...parsed.searchParams.keys()].some((key) => key !== "sslmode")
    ) {
      throw new Error(
        "Production DATABASE_URL requires sslmode=verify-full with no other query parameters",
      );
    }
  }
}
