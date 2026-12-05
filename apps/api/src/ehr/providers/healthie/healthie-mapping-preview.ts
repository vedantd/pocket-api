import { BadRequestException } from "@nestjs/common";
import type { TherapyService } from "../../domain/canonical-visit";

interface Selection {
  previewId: string;
  eligibilityProvider: "mock" | "stedi";
  externalAppointmentTypeId: string;
  serviceType: TherapyService;
  timeZone: string;
}

export function parseMappingSelection(body: unknown): Selection {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("Invalid mapping selection");
  }
  const value = body as Record<string, unknown>;
  if (
    Object.keys(value).length !== 5 ||
    typeof value.previewId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      value.previewId,
    ) ||
    (value.eligibilityProvider !== "mock" &&
      value.eligibilityProvider !== "stedi") ||
    typeof value.externalAppointmentTypeId !== "string" ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(value.externalAppointmentTypeId) ||
    (value.serviceType !== "PT" &&
      value.serviceType !== "OT" &&
      value.serviceType !== "ST") ||
    typeof value.timeZone !== "string" ||
    value.timeZone.length > 80
  ) {
    throw new BadRequestException("Invalid mapping selection");
  }
  return {
    previewId: value.previewId,
    eligibilityProvider: value.eligibilityProvider,
    externalAppointmentTypeId: value.externalAppointmentTypeId,
    serviceType: value.serviceType,
    timeZone: value.timeZone,
  };
}

