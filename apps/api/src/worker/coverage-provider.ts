import type { VerificationSnapshotV1 } from "../verifications/verification-input";
import type { CoverageEvidence } from "./verification-transitions";

export type CoverageProviderResult =
  | { kind: "EVIDENCE"; evidence: CoverageEvidence }
  | { kind: "REJECTED" }
  | { kind: "UNCERTAIN" };

export interface CoverageProviderRequest {
  verificationId: string;
  snapshot: VerificationSnapshotV1;
  signal: AbortSignal;
}

// Only validated coverage requests may use this contract. A benefits check
// requires a separate result contract and must not be silently downgraded.
export interface CoverageProvider {
  readonly name: "MOCK" | "STEDI";
  verify(request: CoverageProviderRequest): Promise<CoverageProviderResult>;
}

// The worker chooses one provider after validating the immutable snapshot.
export type CoverageProviderSelection =
  | CoverageProvider
  | ((snapshot: VerificationSnapshotV1) => CoverageProvider);
