import { matchesHealthieMockSyntheticIdentity } from "../verifications/stedi-synthetic-fixture";
import type {
  CoverageProvider,
  CoverageProviderRequest,
  CoverageProviderResult,
} from "./coverage-provider";

export class MockCoverageProvider implements CoverageProvider {
  readonly name = "MOCK" as const;

  async verify(
    request: CoverageProviderRequest,
  ): Promise<CoverageProviderResult> {
    const { snapshot, verificationId, signal } = request;
    if (signal.aborted) return { kind: "UNCERTAIN" };
    // Explicit synthetic fixture identifiers only. Never fabricate coverage
    // for arbitrary member IDs, real payers, or benefits requests.
    if (snapshot.kind !== "COVERAGE" || snapshot.policy.payerId !== "MOCK") {
      return { kind: "REJECTED" };
    }

    let coverage: "ACTIVE" | "INACTIVE" | "UNKNOWN";
    switch (snapshot.policy.memberId) {
      case "TEST-ACTIVE":
        coverage = "ACTIVE";
        break;
      case "TEST-INACTIVE":
        coverage = "INACTIVE";
        break;
      case "TEST-UNKNOWN":
        coverage = "UNKNOWN";
        break;
      case "TEST-UNCERTAIN":
        return { kind: "UNCERTAIN" };
      default:
        if (
          !matchesHealthieMockSyntheticIdentity(
            snapshot.patient,
            snapshot.policy,
          )
        ) {
          return { kind: "REJECTED" };
        }
        coverage = "ACTIVE";
        break;
    }
    return {
      kind: "EVIDENCE",
      evidence: {
        coverage,
        provider: "MOCK",
        providerReference: verificationId,
        effectiveDate: null,
        terminationDate: null,
      },
    };
  }
}
