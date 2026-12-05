import { setTimeout as delay } from "node:timers/promises";
import type { Database } from "../database/database";
import type { CoverageProvider } from "./coverage-provider";
import { processNextCoverage } from "./process-next-coverage";
import { recoverVerificationLeases } from "./recover-verification-leases";

interface WorkerOperations {
  recover(): Promise<void>;
  processOne(): Promise<boolean>;
  reportFailure(): void;
}

interface WorkerTiming {
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

const timing: WorkerTiming = {
  now: () => performance.now(),
  async sleep(ms, signal) {
    try {
      await delay(ms, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  },
};

// Sequential polling per process; horizontal concurrency is fenced by SQL.
// Stop starts no new iteration and allows a bounded active job to finish.
export async function runWorkerLoop(
  operations: WorkerOperations,
  signal: AbortSignal,
  clock: WorkerTiming = timing,
): Promise<void> {
  let nextRecovery = 0;
  let errorDelay = 1000;
  while (!signal.aborted) {
    let pause = 0;
    try {
      if (clock.now() >= nextRecovery) {
        await operations.recover();
        nextRecovery = clock.now() + 10_000;
      }
      if (signal.aborted) break;
      const worked = await operations.processOne();
      errorDelay = 1000;
      if (!worked) pause = 1000;
    } catch {
      // The original exception may contain clinical/provider details.
      // A failed command is never retried against the same lease here.
      operations.reportFailure();
      pause = errorDelay;
      errorDelay = Math.min(errorDelay * 2, 30_000);
    }
    if (pause && !signal.aborted) await clock.sleep(pause, signal);
  }
}

export function runCoverageWorker(
  db: Database,
  provider: CoverageProvider,
  signal: AbortSignal,
): Promise<void> {
  return runWorkerLoop(
    {
      async recover() {
        await recoverVerificationLeases(db);
      },
      async processOne() {
        const outcome = await processNextCoverage(db, provider);
        return outcome !== "IDLE" && outcome !== "LEASE_NOT_ACCEPTED";
      },
      reportFailure() {
        console.warn("Coverage worker iteration failed");
      },
    },
    signal,
  );
}
