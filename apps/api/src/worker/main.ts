import { validateDatabaseUrl } from "../config/database-url";
import { Database } from "../database/database";
import { MockCoverageProvider } from "./mock-coverage-provider";
import { MockBenefitsProvider } from "./mock-benefits-provider";
import { runVerificationWorker } from "./run-verification-worker";
import { assertRestrictedWorkerRole } from "./runtime-role";

export function readWorkerEnvironment(env: NodeJS.ProcessEnv): string {
  const nodeEnv = env.NODE_ENV ?? "development";
  if (nodeEnv !== "development" && nodeEnv !== "test") {
    throw new Error(
      "Synthetic coverage worker is disabled outside local/test mode",
    );
  }
  if (env.COVERAGE_PROVIDER !== "mock") {
    throw new Error("Explicit mock provider selection is required");
  }
  const url = env.WORKER_DATABASE_URL;
  if (!url) throw new Error("WORKER_DATABASE_URL is required");
  validateDatabaseUrl(url, false);
  return url;
}

async function main(): Promise<void> {
  const db = new Database(readWorkerEnvironment(process.env));
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    await assertRestrictedWorkerRole(db);
    await runVerificationWorker(
      db,
      new MockCoverageProvider(),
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
