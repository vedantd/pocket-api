import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import type { SubmitVerificationDto } from "./verifications.dto";

export function canonicalSubmission(
  actorId: string,
  input: SubmitVerificationDto,
) {
  const request = {
    actorId,
    kind: input.kind,
    priority: input.priority,
    appointmentId: input.appointmentId?.toLowerCase() ?? null,
    patientId: input.patientId?.toLowerCase() ?? null,
    policyId: input.policyId?.toLowerCase() ?? null,
    locationId: input.locationId?.toLowerCase() ?? null,
    serviceDate: input.serviceDate ?? null,
    serviceType: input.serviceType ?? null,
    // Preserve the original canonical hash for existing primary requests.
    ...(input.parentId ? { parentId: input.parentId.toLowerCase() } : {}),
  };
  if (request.appointmentId !== null) {
    if (
      request.patientId !== null ||
      request.policyId !== null ||
      request.serviceDate !== null ||
      request.serviceType !== null
    ) {
      throw new BadRequestException("Appointment context is derived");
    }
  } else if (
    !request.patientId ||
    !request.policyId ||
    !request.serviceDate ||
    request.serviceDate < "1900-01-01" ||
    request.serviceDate > "9998-12-31" ||
    (request.kind === "BENEFITS" && !request.serviceType)
  ) {
    throw new BadRequestException("Incomplete verification context");
  }
  return {
    request,
    hash: createHash("sha256").update(JSON.stringify(request)).digest(),
  };
}

export interface VerificationSnapshotV1 {
  clinic: { id: string; name: string; npi: string };
  location: { id: string; name: string };
  patient: {
    id: string;
    revision: number;
    firstName: string;
    lastName: string;
    dateOfBirth: string;
  };
  policy: {
    id: string;
    payerId: string;
    payerName: string;
    memberId: string;
    groupNumber: string | null;
    relationship: string;
    subscriber: {
      firstName: string;
      lastName: string;
      dateOfBirth: string;
    };
  };
  appointment: { id: string; revision: number } | null;
  serviceDate: string;
  serviceType: string | null;
  kind: "COVERAGE" | "BENEFITS";
}
