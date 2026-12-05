import type { CoverageProviderRequest } from "./coverage-provider";

// Keep the mock fixture independent of payer transports. This deliberately
// has no network dependency or configuration to switch to a live provider.
export class MockBenefitsProvider {
  readonly name = "MOCK" as const;

  async verify(request: CoverageProviderRequest) {
    const { snapshot, verificationId, signal } = request;
    if (signal.aborted) return { kind: "UNCERTAIN" } as const;
    if (
      snapshot.kind !== "BENEFITS" ||
      snapshot.serviceType === null ||
      snapshot.policy.payerId !== "MOCK"
    ) {
      return { kind: "REJECTED" } as const;
    }

    const base = {
      provider: "MOCK" as const,
      providerReference: verificationId,
      effectiveDate: null,
      terminationDate: null,
    };
    switch (snapshot.policy.memberId) {
      case "TEST-INACTIVE":
        return {
          kind: "EVIDENCE",
          evidence: { ...base, coverage: "INACTIVE", items: [] },
        } as const;
      case "TEST-UNKNOWN":
      case "TEST-UNCERTAIN":
        return { kind: "UNCERTAIN" } as const;
      case "TEST-ACTIVE":
        return {
          kind: "EVIDENCE",
          evidence: {
            ...base,
            coverage: "ACTIVE",
            items: [
              {
                metric: "COPAY",
                network: "IN_NETWORK",
                coverageLevel: "INDIVIDUAL",
                period: "PER_VISIT",
                total: 2500,
                remaining: null,
              },
              {
                metric: "COINSURANCE",
                network: "IN_NETWORK",
                coverageLevel: "INDIVIDUAL",
                period: "PER_VISIT",
                total: 2000,
                remaining: null,
              },
              {
                metric: "DEDUCTIBLE",
                network: "IN_NETWORK",
                coverageLevel: "INDIVIDUAL",
                period: "PLAN_YEAR",
                total: 100000,
                remaining: 25000,
              },
              {
                metric: "OUT_OF_POCKET",
                network: "IN_NETWORK",
                coverageLevel: "INDIVIDUAL",
                period: "PLAN_YEAR",
                total: 500000,
                remaining: 100000,
              },
              {
                metric: "VISIT_LIMIT",
                network: "IN_NETWORK",
                coverageLevel: "INDIVIDUAL",
                period: "PLAN_YEAR",
                total: 20,
                remaining: 12,
              },
            ],
          },
        } as const;
      default:
        return { kind: "REJECTED" } as const;
    }
  }
}
