import type { Database } from "../database/database";
import { claimBenefitsVerification } from "./claim-verification";
import type { CoverageProviderRequest } from "./coverage-provider";
import { validateBenefitItems } from "./validate-benefit-items";
import { validateCoverageResult } from "./validate-coverage-result";
import { validateVerificationSnapshot } from "./validate-verification-snapshot";
import {
  completeBenefitsVerification,
  prepareDispatch,
  finishVerification,
} from "./verification-transitions";
import type { BenefitsEvidence } from "./verification-transitions";

type BenefitsProviderResult =
  | { kind: "EVIDENCE"; evidence: BenefitsEvidence }
  | { kind: "REJECTED" }
  | { kind: "UNCERTAIN" };

export interface BenefitsProvider {
  readonly name: "MOCK";
  verify(request: CoverageProviderRequest): Promise<unknown>;
}

const MAX_PROVIDER_TIMEOUT_MS = 15_000;

function validateBenefitsResult(value: unknown): BenefitsProviderResult {
  const uncertain = { kind: "UNCERTAIN" } as const;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return uncertain;
  }
  const result = value as Record<string, unknown>;
  if (result.kind === "REJECTED" && Object.keys(result).length === 1) {
    return { kind: "REJECTED" };
  }
  if (
    result.kind !== "EVIDENCE" ||
    Object.keys(result).length !== 2 ||
    typeof result.evidence !== "object" ||
    result.evidence === null ||
    Array.isArray(result.evidence)
  ) {
    return uncertain;
  }
  const evidence = result.evidence as Record<string, unknown>;
  if (!Object.hasOwn(evidence, "items")) return uncertain;
  const { items: rawItems, ...coverageFields } = evidence;
  const coverage = validateCoverageResult(
    { kind: "EVIDENCE", evidence: coverageFields },
    "MOCK",
  );
  if (
    coverage.kind !== "EVIDENCE" ||
    coverage.evidence.coverage === "UNKNOWN"
  ) {
    return uncertain;
  }
  const items = validateBenefitItems(rawItems, coverage.evidence.coverage);
  if (!items) return uncertain;
  return {
    kind: "EVIDENCE",
    evidence: {
      ...coverage.evidence,
      coverage: coverage.evidence.coverage,
      items,
    },
  };
}

export type BenefitsWorkResult =
  | "IDLE"
  | "LEASE_NOT_ACCEPTED"
  | "COMPLETED"
  | "FAILED"
  | "NEEDS_REVIEW";

async function boundedVerify(
  provider: BenefitsProvider,
  request: Omit<CoverageProviderRequest, "signal">,
  timeoutMs: number,
): Promise<BenefitsProviderResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<BenefitsProviderResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ kind: "UNCERTAIN" });
      }, timeoutMs);
    });
    const result = await Promise.race([
      timeout,
      provider.verify({ ...request, signal: controller.signal }),
    ]);
    return validateBenefitsResult(result);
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
export async function processNextBenefits(
  db: Database,
  provider: BenefitsProvider,
  timeoutMs = MAX_PROVIDER_TIMEOUT_MS,
): Promise<BenefitsWorkResult> {
  if (provider.name !== "MOCK") {
    throw new Error("Only synthetic benefits providers are enabled");
  }
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_PROVIDER_TIMEOUT_MS
  ) {
    throw new Error("Invalid provider timeout");
  }
  const claim = await claimBenefitsVerification(db);
  if (!claim) return "IDLE";

  const snapshot = validateVerificationSnapshot(claim);
  const contextMatches =
    snapshot?.kind === "BENEFITS" &&
    (
      await db.query<{ accepted: boolean }>(
        "SELECT app.benefits_snapshot_matches_context($1,$2,$3) AS accepted",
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

  // The database enforces 30s headroom on a 60s lease. If intent cannot
  // be committed, never call the provider, including ambiguous DB errors.
  const dispatch = await prepareDispatch(db, claim, "BENEFITS");
  if (dispatch !== "DISPATCH") return dispatch;

  const result = await boundedVerify(
    provider,
    { verificationId: claim.verificationId, snapshot },
    timeoutMs,
  );
  if (result.kind === "EVIDENCE") {
    const accepted = await completeBenefitsVerification(
      db,
      claim,
      result.evidence,
    );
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
