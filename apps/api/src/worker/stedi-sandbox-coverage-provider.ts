import {
  matchesStediSyntheticCoverage,
  STEDI_SANDBOX_FIXTURE,
} from "../verifications/stedi-synthetic-fixture";
import type {
  CoverageProvider,
  CoverageProviderRequest,
  CoverageProviderResult,
} from "./coverage-provider";
import type { StediDiagnosticSink } from "./stedi-coverage";
import { isStediTestKey } from "./stedi-test-key";
import { StediCoverageProvider } from "./stedi-coverage-provider";

export { STEDI_SANDBOX_FIXTURE };

export class StediSandboxCoverageProvider implements CoverageProvider {
  readonly name = "STEDI" as const;
  private readonly provider: StediCoverageProvider;

  constructor(
    apiKey: string,
    transport: typeof fetch,
    diagnostic?: StediDiagnosticSink,
  ) {
    if (!isStediTestKey(apiKey)) {
      throw new Error("Stedi sandbox requires a test key");
    }
    this.provider = new StediCoverageProvider(apiKey, transport, diagnostic);
  }

  async verify(
    request: CoverageProviderRequest,
  ): Promise<CoverageProviderResult> {
    if (request.signal.aborted) return { kind: "UNCERTAIN" };
    const { snapshot } = request;
    const { policy, patient, clinic } = snapshot;
    const fixture = STEDI_SANDBOX_FIXTURE;
    if (
      snapshot.kind !== "COVERAGE" ||
      clinic.npi !== fixture.npi ||
      policy.groupNumber !== null ||
      !matchesStediSyntheticCoverage(patient, policy, snapshot.serviceDate) ||
      !matchesStediSyntheticCoverage(
        policy.subscriber,
        policy,
        snapshot.serviceDate,
      )
    ) {
      return { kind: "REJECTED" };
    }
    return this.provider.verify(request);
  }
}
