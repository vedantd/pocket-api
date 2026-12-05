import { validateDatabaseUrl } from "../config/database-url";
import { readPoolLimit } from "../config/pool-limit";
import {
  assertSyntheticDatabase,
  readSyntheticCloud,
} from "../config/synthetic-cloud";
import { Database } from "../database/database";
import { MockCoverageProvider } from "./mock-coverage-provider";
import { MockBenefitsProvider } from "./mock-benefits-provider";
import { runVerificationWorker } from "./run-verification-worker";
import { assertRestrictedWorkerRole } from "./runtime-role";
import { readSandboxKey } from "./stedi-sandbox-cli";
import { StediSandboxCoverageProvider } from "./stedi-sandbox-coverage-provider";
import type { CoverageProviderSelection } from "./coverage-provider";

export function readWorkerEnvironment(env: NodeJS.ProcessEnv): string {
  const nodeEnv = env.NODE_ENV ?? "development";
  const syntheticCloud = readSyntheticCloud(env);
  if (syntheticCloud && env.COVERAGE_PROVIDER !== "mock") {
    throw new Error("Synthetic cloud permits only mock coverage");
  }
  if (nodeEnv !== "development" && nodeEnv !== "test" && !syntheticCloud) {
    throw new Error(
      "Synthetic coverage worker is disabled outside local/test mode",
    );
  }
  if (env.COVERAGE_PROVIDER === "stedi-sandbox") {
    readSandboxKey(env);
  } else if (env.COVERAGE_PROVIDER !== "mock") {
    throw new Error("Explicit supported provider selection is required");
  }
  const url = env.WORKER_DATABASE_URL;
  if (!url) throw new Error("WORKER_DATABASE_URL is required");
  validateDatabaseUrl(url, syntheticCloud);
  if (syntheticCloud) assertSyntheticDatabase(url);
  if (
    env.COVERAGE_PROVIDER === "stedi-sandbox" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)
  ) {
    throw new Error("Stedi sandbox requires a local worker database");
  }
  return url;
}

export function selectCoverageProvider(
  env: NodeJS.ProcessEnv,
  transport: typeof fetch,
): CoverageProviderSelection {
  // Validate configuration even when called independently of startup.
  readWorkerEnvironment(env);
  const mock = new MockCoverageProvider();
  if (env.COVERAGE_PROVIDER === "mock") return mock;
  const sandbox = new StediSandboxCoverageProvider(
    readSandboxKey(env),
    transport,
  );
  return (snapshot) => (snapshot.policy.payerId === "MOCK" ? mock : sandbox);
}

async function main(): Promise<void> {
  const db = new Database(
    readWorkerEnvironment(process.env),
    readPoolLimit(process.env.WORKER_DATABASE_POOL_MAX),
  );
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    await assertRestrictedWorkerRole(db);
    await runVerificationWorker(
      db,
      selectCoverageProvider(process.env, fetch),
      new MockBenefitsProvider(),
      controller.signal,
    );
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    await db.onApplicationShutdown();
  }
}

if (require.main === module) {
  void main().catch(() => {
    console.error("Coverage worker failed to start or stopped unexpectedly");
    process.exitCode = 1;
  });
}
