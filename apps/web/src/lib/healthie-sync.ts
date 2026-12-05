import { ApiError, apiRequest, clinicPath } from "./api.ts";

export type SyncReadiness = "READY" | "DISABLED" | "UNAVAILABLE";

export type SyncResult =
  | { kind: "DISABLED" | "UNAVAILABLE" | "REVIEW" }
  | {
      kind: "COMPLETE" | "INTERRUPTED";
      total: number;
      imported: number;
      created: number;
      review: number;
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
  if (kind === "REVIEW" || kind === "DISABLED" || kind === "UNAVAILABLE") {
    return { kind };
  }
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
  return { kind, total, imported, created, review };
}

export interface SyncConfiguration {
  kind: SyncReadiness;
  stediSandboxEnabled: boolean;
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
      return {
        kind,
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
): Promise<SyncResult> {
  return parseSyncResult(
    await apiRequest<unknown>(
      clinicPath(clinicId, "/ehr/healthie/sync"),
      { method: "POST", body: {}, ...(signal ? { signal } : {}) },
      transport,
    ),
  );
}
