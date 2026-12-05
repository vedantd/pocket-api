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

export type DispatchOutcome =
  | "DISPATCH"
  | "NEEDS_REVIEW"
  | "LEASE_NOT_ACCEPTED";

export async function prepareDispatch(
  db: Database,
  lease: Lease,
  kind: "COVERAGE" | "BENEFITS",
): Promise<DispatchOutcome> {
  const result = await db.query<{ outcome: string }>(
    "SELECT app.prepare_verification_dispatch($1,$2,$3,$4) AS outcome",
    [lease.organizationId, lease.verificationId, lease.leaseToken, kind],
  );
  const outcome = result.rows[0]?.outcome;
  if (outcome === "DISPATCH" || outcome === "NEEDS_REVIEW") return outcome;
  return "LEASE_NOT_ACCEPTED";
}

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

export interface BenefitItem {
  metric:
    | "COPAY"
    | "COINSURANCE"
    | "DEDUCTIBLE"
    | "OUT_OF_POCKET"
    | "VISIT_LIMIT";
  network: "IN_NETWORK" | "OUT_OF_NETWORK" | "UNKNOWN";
  coverageLevel: "INDIVIDUAL" | "FAMILY" | "UNKNOWN";
  period: "PER_VISIT" | "CALENDAR_YEAR" | "PLAN_YEAR" | "LIFETIME" | "UNKNOWN";
  total: number | null;
  remaining: number | null;
}

export interface BenefitsEvidence extends CoverageEvidence {
  coverage: "ACTIVE" | "INACTIVE";
  items: BenefitItem[];
}

export async function completeBenefitsVerification(
  db: Database,
  lease: Lease,
  evidence: BenefitsEvidence,
): Promise<boolean> {
  const result = await db.query<{ accepted: boolean }>(
    "SELECT app.complete_benefits_verification($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS accepted",
    [
      lease.organizationId,
      lease.verificationId,
      lease.leaseToken,
      evidence.coverage,
      evidence.provider,
      evidence.providerReference,
      evidence.effectiveDate,
      evidence.terminationDate,
      JSON.stringify(evidence.items),
    ],
  );
  return result.rows[0]?.accepted === true;
}

export async function beginBenefitsDispatch(
  db: Database,
  lease: Lease,
): Promise<boolean> {
  const result = await db.query<{ accepted: boolean }>(
    "SELECT app.begin_benefits_dispatch($1,$2,$3) AS accepted",
    [lease.organizationId, lease.verificationId, lease.leaseToken],
  );
  return result.rows[0]?.accepted === true;
}
