import { ApiError, apiRequest, clinicPath } from "./api";

export type IntegrationStatus =
  | "AVAILABLE"
  | "REGISTERED"
  | "UNAVAILABLE"
  | "DISABLED";

function status(value: unknown): IntegrationStatus {
  if (typeof value !== "object" || value === null) {
    throw new ApiError(502);
  }
  const kind = (value as { kind?: unknown }).kind;
  if (
    kind === "AVAILABLE" ||
    kind === "REGISTERED" ||
    kind === "UNAVAILABLE"
  ) {
    return kind;
  }
  throw new ApiError(502);
}

export async function getHealthieStatus(
  clinicId: string,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<IntegrationStatus> {
  try {
    return status(
      await apiRequest<unknown>(
        clinicPath(clinicId, "/ehr/healthie"),
        signal ? { signal } : {},
        transport,
      ),
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return "DISABLED";
    throw error;
  }
}

export async function connectHealthie(
  clinicId: string,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<IntegrationStatus | "REVIEW"> {
  const result = await apiRequest<unknown>(
    clinicPath(clinicId, "/ehr/healthie/connect"),
    { method: "POST", body: {}, ...(signal ? { signal } : {}) },
    transport,
  );
  if (typeof result === "object" && result !== null && "kind" in result) {
    if (result.kind === "CONNECTED") return "REGISTERED";
    if (result.kind === "REVIEW") return "REVIEW";
  }
  return status(result);
}
