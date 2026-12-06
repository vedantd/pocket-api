import { apiRequest, clinicPath } from "./api.ts";

export type ExecutionState =
  | "QUEUED"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED"
  | "NEEDS_REVIEW";
export type CoverageState = "ACTIVE" | "INACTIVE" | "UNKNOWN";
export type VerificationKind = "COVERAGE" | "BENEFITS";
export type Priority = "NORMAL" | "SAME_DAY";

interface Check {
  id: string;
  executionState: ExecutionState;
  coverageState: CoverageState;
  requestedAt: string;
  kind: VerificationKind;
  priority: Priority;
  patientId: string;
  patientRevision: number;
  contextCurrent: boolean;
  policyId: string;
  locationId: string;
  parentId: string | null;
  appointmentId: string | null;
  serviceDate: string;
  serviceType: string | null;
  finishedAt: string | null;
  failureCode: string | null;
}

export interface WorklistItem extends Check {
  patientName: string;
  currentPatientRevision: number;
  payerName: string;
  maskedMemberId: string;
  locationName: string;
}

export interface WorklistPage {
  verifications: WorklistItem[];
  nextCursor: string | null;
}

export interface Metrics {
  total: number;
  primary: number;
  rechecks: number;
  primaryCompleted: number;
  rechecksCompleted: number;
  execution: {
    queued: number;
    processing: number;
    completed: number;
    failed: number;
    needsReview: number;
  };
  completedCoverage: {
    active: number;
    inactive: number;
    unknown: number;
  };
}

export interface Filters {
  executionState?: ExecutionState;
  coverageState?: CoverageState;
  kind?: VerificationKind;
  priority?: Priority;
  locationId?: string;
  patientId?: string;
  from?: string;
  through?: string;
}

export interface Search {
  searchBy: "PATIENT_NAME" | "MEMBER_ID" | "CHECK_ID";
  query: string;
}

export interface BenefitItem {
  metric:
    | "COPAY"
    | "DEDUCTIBLE"
    | "OUT_OF_POCKET"
    | "COINSURANCE"
    | "VISIT_LIMIT";
  network: string;
  coverageLevel: string;
  period: string;
  total: number | null;
  remaining: number | null;
}

export interface VerificationDetail extends Check {
  appointmentRevision: number | null;
  evidence: {
    schemaVersion: number;
    provider: string;
    effectiveDate: string | null;
    terminationDate: string | null;
    recordedAt: string | null;
  } | null;
  benefits: { items: BenefitItem[] } | null;
}

export function worklistRequest(
  clinicId: string,
  filters: Filters,
  search: Search | null,
  cursor: string | null,
  metrics = false,
) {
  const path = clinicPath(clinicId, "/verifications");
  const params: Record<string, string> = {};
  for (const key of [
    "executionState",
    "coverageState",
    "kind",
    "priority",
    "locationId",
    "patientId",
    "from",
    "through",
  ] as const) {
    const value = filters[key];
    if (value) params[key] = value;
  }
  if (cursor && !metrics) params.after = cursor;
  if (search) {
    return {
      path: path + (metrics ? "/search/metrics" : "/search"),
      options: {
        method: "POST" as const,
        body: {
          ...params,
          searchBy: search.searchBy,
          query: search.query.trim(),
        },
      },
    };
  }
  const query = new URLSearchParams(params).toString();
  return {
    path: path + (metrics ? "/metrics" : "") + (query ? "?" + query : ""),
    options: { method: "GET" as const },
  };
}

export function fetchWorklist(
  clinicId: string,
  filters: Filters,
  search: Search | null,
  cursor: string | null,
  signal: AbortSignal,
) {
  const request = worklistRequest(clinicId, filters, search, cursor);
  return apiRequest<WorklistPage>(request.path, { ...request.options, signal });
}

export function fetchMetrics(
  clinicId: string,
  filters: Filters,
  search: Search | null,
  signal: AbortSignal,
) {
  const request = worklistRequest(clinicId, filters, search, null, true);
  return apiRequest<Metrics>(request.path, { ...request.options, signal });
}

export function fetchVerification(
  clinicId: string,
  verificationId: string,
  signal: AbortSignal,
) {
  return apiRequest<VerificationDetail>(
    clinicPath(clinicId, "/verifications/" + verificationId),
    { signal },
  );
}

export function benefitValue(
  metric: BenefitItem["metric"],
  value: number | null,
) {
  if (value === null) return "Unavailable";
  if (metric === "VISIT_LIMIT") return String(value);
  if (metric === "COINSURANCE") return (value / 100).toFixed(2) + "%";
  return "$" + (value / 100).toFixed(2);
}

export function statusLabel(
  item: Pick<Check, "executionState" | "coverageState"> &
    Partial<Pick<Check, "contextCurrent">>,
) {
  if (item.executionState !== "COMPLETED") {
    return {
      QUEUED: "Queued",
      PROCESSING: "Processing",
      FAILED: "Failed",
      NEEDS_REVIEW: "Needs review",
    }[item.executionState];
  }
  if (item.contextCurrent === false) {
    return "Historical result — recheck";
  }
  return {
    ACTIVE: "Active coverage",
    INACTIVE: "Inactive coverage",
    UNKNOWN: "Coverage unknown",
  }[item.coverageState];
}

export type ServiceType = "PT" | "OT" | "ST";

interface SubmitBase {
  kind: VerificationKind;
  priority: Priority;
  parentId?: string;
  locationId?: string;
}

export type VerificationInput = SubmitBase &
  (
    | { appointmentId: string }
    | {
        patientId: string;
        policyId: string;
        serviceDate: string;
        serviceType: ServiceType;
      }
  );

export interface Submission {
  id: string;
  executionState: ExecutionState;
  coverageState: CoverageState;
  requestedAt: string;
}

export function submitVerification(
  clinicId: string,
  input: VerificationInput,
  idempotencyKey: string,
) {
  return apiRequest<Submission>(clinicPath(clinicId, "/verifications"), {
    method: "POST",
    body: input,
    idempotencyKey,
  });
}

export interface BulkVerificationItem {
  idempotencyKey: string;
  input: VerificationInput;
}

export type BulkVerificationResult =
  | { idempotencyKey: string; outcome: "ACCEPTED"; verification: Submission }
  | {
      idempotencyKey: string;
      outcome: "REJECTED";
      reason: "INVALID_INPUT" | "NOT_FOUND" | "CONFLICT";
    };

export const MAX_BULK_CHECKS = 20;

export async function submitBulkVerifications(
  clinicId: string,
  items: readonly BulkVerificationItem[],
  transport: typeof fetch = fetch,
): Promise<BulkVerificationResult[]> {
  if (items.length < 1 || items.length > MAX_BULK_CHECKS) {
    throw new Error("Select one to twenty appointments");
  }
  const expected = new Set(items.map((item) => item.idempotencyKey));
  if (expected.size !== items.length) throw new Error("Duplicate request key");
  const response = await apiRequest<{ results: BulkVerificationResult[] }>(
    clinicPath(clinicId, "/verifications/bulk"),
    { method: "POST", body: { items } },
    transport,
  );
  if (
    !Array.isArray(response.results) ||
    response.results.length !== items.length
  ) {
    throw new Error("Incomplete batch response");
  }
  for (const result of response.results) {
    if (!result || !expected.delete(result.idempotencyKey)) {
      throw new Error("Invalid batch response");
    }
    if (
      (result.outcome === "ACCEPTED" &&
        typeof result.verification?.id === "string") ||
      (result.outcome === "REJECTED" &&
        ["INVALID_INPUT", "NOT_FOUND", "CONFLICT"].includes(result.reason))
    ) {
      continue;
    }
    throw new Error("Invalid batch response");
  }
  return response.results;
}
