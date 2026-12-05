import type { Database } from "../database/database";
import type { VerificationClaim } from "./claim-verification";

type Lease = Pick<
  VerificationClaim,
  "organizationId" | "verificationId" | "leaseToken"
>;

export type VerificationOutcome =
  | {
      execution: "COMPLETED";
      coverage: "ACTIVE" | "INACTIVE" | "UNKNOWN";
      failure: null;
    }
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
