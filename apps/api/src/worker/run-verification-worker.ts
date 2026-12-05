import type { Database } from "../database/database";
import type { CoverageProviderSelection } from "./coverage-provider";
import { processNextBenefits } from "./process-next-benefits";
import type { BenefitsProvider } from "./process-next-benefits";
import { processNextCoverage } from "./process-next-coverage";
import { recoverVerificationLeases } from "./recover-verification-leases";
import { runWorkerLoop } from "./run-coverage-worker";

type WorkOutcome = Awaited<ReturnType<typeof processNextCoverage>>;
type ProcessJob = () => Promise<WorkOutcome>;

// Alternate the preferred queue on every iteration, including failures.
// Probe the other queue when the preferred one is empty. Never begin a
// second job after shutdown or after a potentially ambiguous lease result.
export function createFairProcessor(
  coverage: ProcessJob,
  benefits: ProcessJob,
  signal: AbortSignal,
): () => Promise<boolean> {
  let preferCoverage = true;
  return async () => {
    if (signal.aborted) return false;
    const first = preferCoverage ? coverage : benefits;
    const second = preferCoverage ? benefits : coverage;
    preferCoverage = !preferCoverage;
    let outcome = await first();
    if (outcome === "IDLE" && !signal.aborted) {
      outcome = await second();
    }
    return outcome !== "IDLE" && outcome !== "LEASE_NOT_ACCEPTED";
  };
}

export function runVerificationWorker(
  db: Database,
  coverage: CoverageProviderSelection,
  benefits: BenefitsProvider,
  signal: AbortSignal,
): Promise<void> {
  return runWorkerLoop(
    {
      async recover() {
        await recoverVerificationLeases(db);
      },
      processOne: createFairProcessor(
        () => processNextCoverage(db, coverage),
        () => processNextBenefits(db, benefits),
        signal,
      ),
      reportFailure() {
        console.warn("Verification worker iteration failed");
      },
    },
    signal,
  );
}
