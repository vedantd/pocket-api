import { ApiError, apiRequest, clinicPath } from "./api.ts";

export type SyncReadiness = "READY" | "DISABLED" | "UNAVAILABLE";

const reviewLabels: Readonly<Record<string, string>> = {
  PATIENT_INVALID: "Patient details are incomplete or invalid.",
  COVERAGE_UNSUPPORTED: "Insurance details require review.",
  PAYER_UNMAPPED: "The source insurance plan has no supported mapping.",
  APPOINTMENT_UNSUPPORTED:
    "The appointment is not eligible for automatic import.",
  SERVICE_UNMAPPED: "The appointment type has no service mapping.",
  TIME_ZONE_INVALID: "The service mapping time zone is invalid.",
  SOURCE_REVISION_MISSING: "The source revision is missing.",
  SOURCE_REVISION_REJECTED: "The source revision is stale or invalid.",
  SOURCE_HISTORY_MISSING: "The existing source history is incomplete.",
  SOURCE_APPOINTMENT_REVIEW: "An appointment change requires review.",
  SOURCE_CLINICAL_REVIEW: "A clinical source change requires review.",
  ELIGIBILITY_PROVIDER_UNSUPPORTED:
    "The configured eligibility provider cannot process this fixture.",
  CLINICAL_CONFLICT:
    "Clinical data or automatic coverage conflicts prevented this import.",
  FIXTURE_INCOMPLETE: "The approved fixture has incomplete clinical data.",
  FIXTURE_NOT_APPROVED: "The approved fixture configuration does not match.",
  CREDENTIAL_UNAVAILABLE: "The sandbox credential is unavailable.",
  SYNC_BUSY: "A synchronization operation is already running or cooling down.",
  AUTH_REJECTED: "Healthie rejected the sandbox credentials.",
  RATE_LIMITED: "Healthie temporarily limited requests.",
  HTTP_REJECTED: "Healthie rejected the read request.",
  GRAPHQL_REJECTED: "Healthie could not complete the clinical read.",
  INVALID_RESPONSE: "Healthie returned an unsupported clinical response.",
  TRANSPORT_FAILURE: "The Healthie connection could not complete.",
  SCOPE_MISMATCH: "The source scope did not match the approved fixture.",
  INVALID_INPUT: "The approved read window or fixture is invalid.",
  PAGINATION_LIMIT: "The approved read exceeded the page limit.",
  PAGINATION_CONFLICT: "The source returned inconsistent pages.",
  ROSTER_LIMIT: "The demo roster exceeded its configured limit.",
  COHORT_LIMIT: "The demo cohort exceeded its configured limit.",
};

export function syncReviewLabel(reason: unknown): string | undefined {
  return typeof reason === "string" && Object.hasOwn(reviewLabels, reason)
    ? reviewLabels[reason]
    : undefined;
}

export type SyncResult =
  | { kind: "DISABLED" | "UNAVAILABLE" }
  | { kind: "REVIEW"; reason?: string }
  | {
      kind: "COMPLETE" | "INTERRUPTED";
      total: number;
      imported: number;
      created: number;
      review: number;
      reviewReasons?: { reason: string; count: number }[];
    };

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiError(502);
  }
  return value as Record<string, unknown>;
}

function count(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 100
  ) {
    throw new ApiError(502);
  }
  return value;
}

export function parseSyncResult(value: unknown): SyncResult {
  const raw = record(value);
  const kind = raw.kind;
  if (kind === "REVIEW") {
    return typeof raw.reason === "string" && syncReviewLabel(raw.reason)
      ? { kind, reason: raw.reason }
      : { kind };
  }
  if (kind === "DISABLED" || kind === "UNAVAILABLE") return { kind };
  if (kind !== "COMPLETE" && kind !== "INTERRUPTED") throw new ApiError(502);
  const total = count(raw.total);
  const imported = count(raw.imported);
  const created = count(raw.created);
  const review = count(raw.review);
  if (
    created > imported ||
    imported + review > total ||
    (kind === "COMPLETE" && imported + review !== total)
  ) {
    throw new ApiError(502);
  }
  const result: Extract<SyncResult, { kind: "COMPLETE" | "INTERRUPTED" }> = {
    kind,
    total,
    imported,
    created,
    review,
  };
  if (raw.reviewReasons === undefined) return result;
  if (!Array.isArray(raw.reviewReasons) || raw.reviewReasons.length > 100) {
    throw new ApiError(502);
  }
  const seen = new Set<string>();
  let sum = 0;
  const reasons: { reason: string; count: number }[] = [];
  for (const item of raw.reviewReasons) {
    const entry = record(item);
    const n = count(entry.count);
    if (
      typeof entry.reason !== "string" ||
      !syncReviewLabel(entry.reason) ||
      n === 0 ||
      seen.has(entry.reason)
    ) {
      throw new ApiError(502);
    }
    seen.add(entry.reason);
    sum += n;
    reasons.push({ reason: entry.reason, count: n });
  }
  if (sum !== review) throw new ApiError(502);
  return { ...result, reviewReasons: reasons };
}

export interface SyncConfiguration {
  kind: SyncReadiness;
  stediSandboxEnabled: boolean;
  demoCohort?: { start: string; end: string };
}

export async function getSyncConfiguration(
  clinicId: string,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<SyncConfiguration> {
  try {
    const result = record(
      await apiRequest<unknown>(
        clinicPath(clinicId, "/ehr/healthie/sync"),
        signal ? { signal } : {},
        transport,
      ),
    );
    const kind = result.kind;
    if (kind === "READY" || kind === "DISABLED" || kind === "UNAVAILABLE") {
      if (
        result.stediSandboxEnabled !== undefined &&
        typeof result.stediSandboxEnabled !== "boolean"
      ) {
        throw new ApiError(502);
      }
      let demoCohort: SyncConfiguration["demoCohort"];
      if (result.demoCohort === true) {
        if (
          kind !== "READY" ||
          typeof result.start !== "string" ||
          typeof result.end !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T00:00:00Z$/.test(result.start) ||
          !/^\d{4}-\d{2}-\d{2}T00:00:00Z$/.test(result.end)
        ) {
          throw new ApiError(502);
        }
        demoCohort = { start: result.start, end: result.end };
      }
      return {
        kind,
        ...(demoCohort ? { demoCohort } : {}),
        stediSandboxEnabled:
          kind === "READY" && result.stediSandboxEnabled === true,
      };
    }
    throw new ApiError(502);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { kind: "DISABLED", stediSandboxEnabled: false };
    }
    throw error;
  }
}

export async function getSyncReadiness(
  clinicId: string,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<SyncReadiness> {
  return (await getSyncConfiguration(clinicId, signal, transport)).kind;
}

export async function runHealthieSync(
  clinicId: string,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
  window?: { start: string; end: string },
): Promise<SyncResult> {
  return parseSyncResult(
    await apiRequest<unknown>(
      clinicPath(clinicId, "/ehr/healthie/sync"),
      { method: "POST", body: window ?? {}, ...(signal ? { signal } : {}) },
      transport,
    ),
  );
}
