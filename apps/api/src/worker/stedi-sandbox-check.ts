import { selectStediSyntheticFixture } from "../verifications/stedi-synthetic-fixture";
import type { StediDiagnosticSink } from "./stedi-coverage";
import type { CoverageProviderRequest } from "./coverage-provider";
import {
  StediSandboxCoverageProvider,
} from "./stedi-sandbox-coverage-provider";

export type SandboxCheckResult =
  | "ACTIVE"
  | "INACTIVE"
  | "UNCERTAIN"
  | "REJECTED"
  | "UNEXPECTED_RESULT";

// Fixed, published synthetic identity only. No patient, payer, NPI,
// endpoint, or key inputs from the workflow or command line.
export async function checkStediSandboxCoverage(
  key: string,
  serviceDate: string,
  transport: typeof fetch = fetch,
  diagnostic?: StediDiagnosticSink,
  fixtureName?: string,
): Promise<SandboxCheckResult> {
  const f = selectStediSyntheticFixture(fixtureName);
  const id = "00000000-0000-4000-8000-000000000001";
  const person = {
    firstName: f.firstName,
    lastName: f.lastName,
    dateOfBirth: f.dateOfBirth,
  };
  const request: CoverageProviderRequest = {
    verificationId: id,
    signal: AbortSignal.timeout(15000),
    snapshot: {
      clinic: { id, name: "Synthetic clinic", npi: f.npi },
      location: { id, name: "Synthetic location" },
      patient: { id, revision: 1, ...person },
      policy: {
        id,
        payerId: f.payerId,
        payerName: "Synthetic payer",
        memberId: f.memberId,
        groupNumber: null,
        relationship: "self",
        subscriber: person,
      },
      appointment: null,
      serviceDate,
      serviceType: null,
      kind: "COVERAGE",
    },
  };
  const date = new Date(serviceDate + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== serviceDate
  ) {
    diagnostic?.("REQUEST_REJECTED");
    return "REJECTED";
  }
  const result = await new StediSandboxCoverageProvider(
    key,
    transport,
    diagnostic,
  ).verify(request);
  if (result.kind !== "EVIDENCE") return result.kind;
  if (result.evidence.provider !== "STEDI") return "UNEXPECTED_RESULT";
  return result.evidence.coverage === "UNKNOWN"
    ? "UNCERTAIN"
    : result.evidence.coverage;
}
