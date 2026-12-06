import { isIP } from "node:net";
import { validateDatabaseUrl } from "./database-url";
import { readPoolLimit } from "./pool-limit";
import {
  assertSyntheticDatabase,
  readReviewerEmails,
  readSyntheticCloud,
} from "./synthetic-cloud";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface Environment {
  port: number;
  host: string;
  nodeEnv: "development" | "test" | "production";
  syntheticCloud: boolean;
  healthieLocalHttpEnabled: boolean;
  swaggerEnabled: boolean;
  databaseUrl: string;
  databasePoolMax: number;
  appOrigin: string;
  trustedProxyIps: string[];
  mailpitUrl: string;
  resendApiKey: string;
  emailFrom: string;
  google: GoogleOAuthConfig | null;
  reviewerEmails?: readonly string[];
}

export function readEnvironment(env: NodeJS.ProcessEnv): Environment {
  const nodeEnv = env.NODE_ENV ?? "development";
  if (
    nodeEnv !== "development" &&
    nodeEnv !== "test" &&
    nodeEnv !== "production"
  ) {
    throw new Error("NODE_ENV must be development, test or production");
  }
  const reviewerEmails = readReviewerEmails(env);
  const syntheticCloud = readSyntheticCloud(env, reviewerEmails !== undefined);
  const portText = env.PORT ?? "3001";
  if (!/^\d+$/.test(portText)) throw new Error("PORT must be an integer");
  const port = Number(portText);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be between 1 and 65535");
  }
  const swagger =
    env.SWAGGER_ENABLED ?? (nodeEnv === "production" ? "false" : "true");
  if (swagger !== "true" && swagger !== "false") {
    throw new Error("SWAGGER_ENABLED must be true or false");
  }
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  validateDatabaseUrl(databaseUrl, nodeEnv === "production");
  if (syntheticCloud) assertSyntheticDatabase(databaseUrl);
  const appOrigin =
    env.APP_ORIGIN ?? (nodeEnv === "production" ? "" : "http://localhost:3000");
  let origin: URL;
  try {
    origin = new URL(appOrigin);
  } catch {
    throw new Error("APP_ORIGIN must be an exact web origin");
  }
  if (
    origin.origin !== appOrigin ||
    !["http:", "https:"].includes(origin.protocol) ||
    (nodeEnv === "production" && origin.protocol !== "https:")
  ) {
    throw new Error(
      "APP_ORIGIN must be an exact origin and use HTTPS in production",
    );
  }
  const trustedProxyIps = (env.TRUSTED_PROXY_IPS ?? "")
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);
  if (
    trustedProxyIps.some(
      (ip) => isIP(ip) === 0 || ip === "0.0.0.0" || ip === "::",
    )
  ) {
    throw new Error(
      "TRUSTED_PROXY_IPS must contain exact trusted gateway IP addresses",
    );
  }
  const mailpitUrl = env.MAILPIT_URL ?? "http://127.0.0.1:8025";
  if (
    ![
      "http://127.0.0.1:8025",
      "http://localhost:8025",
      "http://mailpit:8025",
    ].includes(mailpitUrl)
  ) {
    throw new Error("MAILPIT_URL must identify the local synthetic mailbox");
  }
  if (syntheticCloud && mailpitUrl !== "http://mailpit:8025") {
    throw new Error("Synthetic cloud requires the private Mailpit service");
  }
  const resendApiKey = env.RESEND_API_KEY ?? "";
  const emailFrom = env.EMAIL_FROM ?? "";
  if (
    nodeEnv === "production" &&
    !syntheticCloud &&
    (!resendApiKey || !emailFrom)
  ) {
    throw new Error("Production requires a configured email delivery provider");
  }
  const googleClientId = env.GOOGLE_CLIENT_ID ?? "";
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET ?? "";
  if (
    Boolean(googleClientId) !== Boolean(googleClientSecret) ||
    (googleClientId &&
      (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(googleClientId) ||
        googleClientId.length > 255 ||
        !/^[!-~]{1,512}$/.test(googleClientSecret)))
  ) {
    throw new Error("Invalid Google OAuth configuration");
  }
  const google = googleClientId
    ? {
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        redirectUri: appOrigin + "/v1/auth/google/callback",
      }
    : null;
  const healthieLocalHttpEnabled = env.HEALTHIE_LOCAL_HTTP_ENABLED === "true";
  if (
    healthieLocalHttpEnabled &&
    (nodeEnv !== "development" ||
      syntheticCloud ||
      env.HOST !== "127.0.0.1" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(
        new URL(databaseUrl).hostname,
      ))
  ) {
    throw new Error("Healthie HTTP integration requires local development");
  }
  return {
    port,
    host: env.HOST ?? "0.0.0.0",
    nodeEnv,
    syntheticCloud,
    healthieLocalHttpEnabled,
    swaggerEnabled: swagger === "true",
    databaseUrl,
    databasePoolMax: readPoolLimit(env.DATABASE_POOL_MAX),
    appOrigin,
    trustedProxyIps,
    mailpitUrl,
    resendApiKey,
    emailFrom,
    google,
    ...(reviewerEmails ? { reviewerEmails } : {}),
  };
}
