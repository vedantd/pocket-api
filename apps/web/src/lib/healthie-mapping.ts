import { ApiError, apiRequest, clinicPath } from "./api.ts";

type Unavailable = { kind: "DISABLED" | "UNAVAILABLE" | "REVIEW" };
export type MappingPreview = {
  kind: "PREVIEW";
  previewId: string;
  payer: { externalPlanId: string; sourcePayerId: string };
  appointmentTypes: string[];
};
export type MappingSelection = {
  previewId: string;
  eligibilityProvider: "mock" | "stedi";
  externalAppointmentTypeId: string;
  serviceType: "PT" | "OT" | "ST";
  timeZone: string;
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(502);
  }
  return value as Record<string, unknown>;
}

function id(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9.-]{1,64}$/.test(value);
}

function sourceId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    value.trim() === value &&
    !Array.from(value).some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127;
    })
  );
}

export function parseMappingPreview(
  value: unknown,
): MappingPreview | Unavailable {
  const raw = object(value);
  const kind = raw.kind;
  if (kind === "DISABLED" || kind === "UNAVAILABLE" || kind === "REVIEW") {
    return { kind };
  }
  const payer = object(raw.payer);
  if (
    kind !== "PREVIEW" ||
    typeof raw.previewId !== "string" ||
    !/^[0-9a-f-]{36}$/.test(raw.previewId) ||
    !id(payer.externalPlanId) ||
    !sourceId(payer.sourcePayerId) ||
    !Array.isArray(raw.appointmentTypes) ||
    raw.appointmentTypes.length === 0 ||
    raw.appointmentTypes.length > 100 ||
    !raw.appointmentTypes.every(id) ||
    new Set(raw.appointmentTypes).size !== raw.appointmentTypes.length
  ) {
    throw new ApiError(502);
  }
  return {
    kind,
    previewId: raw.previewId,
    payer: {
      externalPlanId: payer.externalPlanId,
      sourcePayerId: payer.sourcePayerId,
    },
    appointmentTypes: [...raw.appointmentTypes],
  };
}

export async function previewHealthieMapping(
  clinicId: string,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
) {
  return parseMappingPreview(
    await apiRequest<unknown>(
      clinicPath(clinicId, "/ehr/healthie/mapping-preview"),
      { method: "POST", body: {}, ...(signal ? { signal } : {}) },
      transport,
    ),
  );
}

export async function confirmHealthieMapping(
  clinicId: string,
  selection: MappingSelection,
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<{ kind: "CONFIRMED" } | Unavailable> {
  const raw = object(
    await apiRequest<unknown>(
      clinicPath(clinicId, "/ehr/healthie/mapping-confirm"),
      {
        method: "POST",
        body: {
          previewId: selection.previewId,
          eligibilityProvider: selection.eligibilityProvider,
          externalAppointmentTypeId: selection.externalAppointmentTypeId,
          serviceType: selection.serviceType,
          timeZone: selection.timeZone,
        },
        ...(signal ? { signal } : {}),
      },
      transport,
    ),
  );
  const kind = raw.kind;
  if (
    kind === "CONFIRMED" ||
    kind === "DISABLED" ||
    kind === "UNAVAILABLE" ||
    kind === "REVIEW"
  ) {
    return { kind };
  }
  throw new ApiError(502);
}
