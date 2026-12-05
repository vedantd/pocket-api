import type { Database } from "../database/database";
import { claimVerification } from "./claim-verification";
import type {
  CoverageProvider,
  CoverageProviderRequest,
  CoverageProviderResult,
  CoverageProviderSelection,
} from "./coverage-provider";
import { validateCoverageResult } from "./validate-coverage-result";
import { validateVerificationSnapshot } from "./validate-verification-snapshot";
import {
  completeVerification,
  prepareDispatch,
  finishVerification,
} from "./verification-transitions";

const MAX_PROVIDER_TIMEOUT_MS = 15_000;

export type CoverageWorkResult =
  | "IDLE"
  | "LEASE_NOT_ACCEPTED"
  | "COMPLETED"
  | "FAILED"
  | "NEEDS_REVIEW";

async function boundedVerify(
  provider: CoverageProvider,
  request: Omit<CoverageProviderRequest, "signal">,
  timeoutMs: number,
): Promise<CoverageProviderResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<CoverageProviderResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ kind: "UNCERTAIN" });
      }, timeoutMs);
    });
    const result = await Promise.race([
      timeout,
      provider.verify({ ...request, signal: controller.signal }),
    ]);
    return validateCoverageResult(result, provider.name);
  } catch {
    // After committed intent, even an apparent transport failure is ambiguous.
    // Do not log errors which might contain identifiers or raw responses.
    return { kind: "UNCERTAIN" };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// Exactly one job per call. Each database command commits independently;
// provider I/O never runs inside a database transaction. A database error
// propagates to the caller; lease recovery handles ambiguous commit outcomes.
export async function processNextCoverage(
  db: Database,
  selection: CoverageProviderSelection,
  timeoutMs = MAX_PROVIDER_TIMEOUT_MS,
): Promise<CoverageWorkResult> {
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_PROVIDER_TIMEOUT_MS
  ) {
    throw new Error("Invalid provider timeout");
  }
  const claim = await claimVerification(db);
  if (!claim) return "IDLE";

  const snapshot = validateVerificationSnapshot(claim);
  const contextMatches =
    snapshot?.kind === "COVERAGE" &&
    (
      await db.query<{ accepted: boolean }>(
        "SELECT app.coverage_snapshot_matches_context($1,$2,$3) AS accepted",
        [claim.organizationId, claim.verificationId, claim.leaseToken],
      )
    ).rows[0]?.accepted === true;
  if (!snapshot || !contextMatches) {
    const accepted = await finishVerification(db, claim, {
      execution: "FAILED",
      coverage: "UNKNOWN",
      failure: "INVALID_SNAPSHOT",
    });
    return accepted ? "FAILED" : "LEASE_NOT_ACCEPTED";
  }

  const provider =
    typeof selection === "function" ? selection(snapshot) : selection;

  // The database enforces 30s headroom on a 60s lease. If intent cannot
  // be committed, never call the provider, including ambiguous DB errors.
  const dispatch = await prepareDispatch(db, claim, "COVERAGE");
  if (dispatch !== "DISPATCH") return dispatch;

  const result = await boundedVerify(
    provider,
    { verificationId: claim.verificationId, snapshot },
    timeoutMs,
  );
  if (result.kind === "EVIDENCE") {
    const accepted = await completeVerification(db, claim, result.evidence);
    return accepted ? "COMPLETED" : "LEASE_NOT_ACCEPTED";
  }
  if (result.kind === "REJECTED") {
    const accepted = await finishVerification(db, claim, {
      execution: "FAILED",
      coverage: "UNKNOWN",
      failure: "PROVIDER_REJECTED",
    });
    return accepted ? "FAILED" : "LEASE_NOT_ACCEPTED";
  }
  const accepted = await finishVerification(db, claim, {
    execution: "NEEDS_REVIEW",
    coverage: "UNKNOWN",
    failure: "PROVIDER_UNCERTAIN",
  });
  return accepted ? "NEEDS_REVIEW" : "LEASE_NOT_ACCEPTED";
}
