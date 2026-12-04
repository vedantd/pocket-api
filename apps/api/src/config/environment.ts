export interface Environment {
  port: number;
  host: string;
  nodeEnv: "development" | "test" | "production";
  swaggerEnabled: boolean;
  databaseUrl: string;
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
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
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
  return {
    port,
    host: env.HOST ?? "0.0.0.0",
    nodeEnv,
    swaggerEnabled: swagger === "true",
    databaseUrl,
  };
}
