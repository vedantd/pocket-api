import type {
  CoverageProvider,
  CoverageProviderRequest,
  CoverageProviderResult,
} from "./coverage-provider";
import type { StediDiagnosticSink } from "./stedi-coverage";
import { isStediTestKey } from "./stedi-test-key";
import { StediCoverageProvider } from "./stedi-coverage-provider";

// Published UnitedHealthcare sandbox identity. No arbitrary application
// demographics or provider identifiers may leave this demo.
export const STEDI_SANDBOX_FIXTURE = Object.freeze({
  payerId: "87726",
  npi: "1999999984",
  memberId: "UHC123456",
  firstName: "Jane",
  lastName: "Doe",
  dateOfBirth: "1971-01-01",
});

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
      policy.relationship !== "self" ||
      clinic.npi !== fixture.npi ||
      policy.payerId !== fixture.payerId ||
      policy.memberId !== fixture.memberId ||
      policy.groupNumber !== null ||
      patient.firstName !== fixture.firstName ||
      patient.lastName !== fixture.lastName ||
      patient.dateOfBirth !== fixture.dateOfBirth ||
      policy.subscriber.firstName !== fixture.firstName ||
      policy.subscriber.lastName !== fixture.lastName ||
      policy.subscriber.dateOfBirth !== fixture.dateOfBirth
    ) {
      return { kind: "REJECTED" };
    }
    return this.provider.verify(request);
  }
}
