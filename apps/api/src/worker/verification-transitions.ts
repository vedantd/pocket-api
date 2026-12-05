import type { Database } from "../database/database";
import type { VerificationClaim } from "./claim-verification";

type Lease = Pick<
  VerificationClaim,
  "organizationId" | "verificationId" | "leaseToken"
>;

export type VerificationOutcome =
  | {
      execution: "FAILED";
      coverage: "UNKNOWN";
      failure: "INVALID_SNAPSHOT" | "PROVIDER_REJECTED";
    }
  | {
      execution: "NEEDS_REVIEW";
      coverage: "UNKNOWN";
      failure: "PROVIDER_UNCERTAIN";
    };

export async function beginDispatch(
  db: Database,
  lease: Lease,
): Promise<boolean> {
  const result = await db.query<{ accepted: boolean }>(
    "SELECT app.begin_verification_dispatch($1,$2,$3) AS accepted",
    [lease.organizationId, lease.verificationId, lease.leaseToken],
  );
  return result.rows[0]?.accepted === true;
}

export async function finishVerification(
  db: Database,
  lease: Lease,
  outcome: VerificationOutcome,
): Promise<boolean> {
  const result = await db.query<{ accepted: boolean }>(
    "SELECT app.finish_verification($1,$2,$3,$4,$5,$6) AS accepted",
    [
      lease.organizationId,
      lease.verificationId,
      lease.leaseToken,
      outcome.execution,
      outcome.coverage,
      outcome.failure,
    ],
  );
  return result.rows[0]?.accepted === true;
}

export interface CoverageEvidence {
  coverage: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  provider: "MOCK" | "STEDI";
  providerReference: string | null;
  effectiveDate: string | null;
  terminationDate: string | null;
}

export async function completeVerification(
  db: Database,
  lease: Lease,
  evidence: CoverageEvidence,
): Promise<boolean> {
  const result = await db.query<{ accepted: boolean }>(
    "SELECT app.complete_verification($1,$2,$3,$4,$5,$6,$7,$8) AS accepted",
    [
      lease.organizationId,
      lease.verificationId,
      lease.leaseToken,
      evidence.coverage,
      evidence.provider,
      evidence.providerReference,
      evidence.effectiveDate,
      evidence.terminationDate,
    ],
  );
  return result.rows[0]?.accepted === true;
}
