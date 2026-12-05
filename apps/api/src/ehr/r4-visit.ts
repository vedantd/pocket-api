// Intentionally offline: untrusted FHIR data is normalized before persistence.
// An active Coverage record is not a payer eligibility determination.
type ObjectValue = Record<string, unknown>;
type Service = "PT" | "OT" | "ST";
type Reason =
  | "PATIENT_INVALID"
  | "COVERAGE_UNSUPPORTED"
  | "PAYER_UNMAPPED"
  | "APPOINTMENT_UNSUPPORTED"
  | "SERVICE_UNMAPPED"
  | "TIME_ZONE_INVALID";

export interface EhrMapping {
  payerReference: string;
  payerId: string;
  payerName: string;
  serviceSystem: string;
  serviceCode: string;
  serviceType: Service;
  timeZone: string;
}

export type EhrImportResult =
  | { kind: "REVIEW"; reason: Reason }
  | {
      kind: "READY";
      patient: {
        externalId: string;
        firstName: string;
        lastName: string;
        dateOfBirth: string;
      };
      policy: {
        externalId: string;
        payerId: string;
        payerName: string;
        memberId: string;
        relationship: "self";
        priority: 1 | 2 | 3;
      };
      appointment: {
        externalId: string;
        scheduledAt: string;
        timeZone: string;
        serviceType: Service;
      };
    };

function object(value: unknown): ObjectValue | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as ObjectValue)
    : undefined;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
}

function id(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9.-]{1,64}$/.test(value)
    ? value
    : undefined;
}

function reference(value: unknown): unknown {
  return object(value)?.reference;
}

function date(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1900-01-01" ||
    value > "9998-12-31"
  ) {
    return false;
  }
  const parsed = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function instant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    ) &&
    date(value.slice(0, 10)) &&
    Number.isFinite(Date.parse(value))
  );
}

function review(reason: Reason): EhrImportResult {
  return { kind: "REVIEW", reason };
}

export function normalizeR4Visit(
  input: { patient: unknown; coverage: unknown; appointment: unknown },
  mapping: EhrMapping,
): EhrImportResult {
  const patient = object(input.patient);
  const patientId = id(patient?.id);
  const officialNames = array(patient?.name)
    .map(object)
    .filter((name) => name?.use === "official");
  const name = officialNames.length === 1 ? officialNames[0] : undefined;
  const given = array(name?.given);
  const firstName = given.length === 1 ? text(given[0], 100) : undefined;
  const lastName = text(name?.family, 100);
  if (
    patient?.resourceType !== "Patient" ||
    patient.active === false ||
    patient.modifierExtension !== undefined ||
    !patientId ||
    !firstName ||
    !lastName ||
    !date(patient.birthDate) ||
    patient.birthDate > new Date().toISOString().slice(0, 10)
  ) {
    return review("PATIENT_INVALID");
  }

  const patientRef = "Patient/" + patientId;
  const coverage = object(input.coverage);
  const coverageId = id(coverage?.id);
  const memberId = text(coverage?.subscriberId, 100);
  const order = coverage?.order;
  const relationships = array(object(coverage?.relationship)?.coding);
  if (
    coverage?.resourceType !== "Coverage" ||
    coverage.status !== "active" ||
    coverage.modifierExtension !== undefined ||
    coverage.period !== undefined ||
    coverage.class !== undefined ||
    !coverageId ||
    reference(coverage.beneficiary) !== patientRef ||
    reference(coverage.subscriber) !== patientRef ||
    relationships.length !== 1 ||
    object(relationships[0])?.system !==
      "http://terminology.hl7.org/CodeSystem/subscriber-relationship" ||
    object(relationships[0])?.code !== "self" ||
    !memberId ||
    (order !== 1 && order !== 2 && order !== 3)
  ) {
    return review("COVERAGE_UNSUPPORTED");
  }
  const payees = array(coverage.payor);
  const payerId = text(mapping.payerId, 80);
  const payerName = text(mapping.payerName, 160);
  if (
    payees.length !== 1 ||
    !/^Organization\/[A-Za-z0-9.-]{1,64}$/.test(mapping.payerReference) ||
    reference(payees[0]) !== mapping.payerReference ||
    !payerId ||
    !payerName
  ) {
    return review("PAYER_UNMAPPED");
  }

  const appointment = object(input.appointment);
  const appointmentId = id(appointment?.id);
  const participants = array(appointment?.participant).map(object);
  const patients = participants.filter((participant) => {
    const ref = reference(participant?.actor);
    return typeof ref === "string" && ref.startsWith("Patient/");
  });
  if (
    appointment?.resourceType !== "Appointment" ||
    appointment.status !== "booked" ||
    appointment.modifierExtension !== undefined ||
    !appointmentId ||
    !instant(appointment.start) ||
    !instant(appointment.end) ||
    Date.parse(appointment.start) >= Date.parse(appointment.end) ||
    patients.length !== 1 ||
    reference(patients[0]?.actor) !== patientRef ||
    patients[0]?.status !== "accepted" ||
    participants.some((participant) => !participant)
  ) {
    return review("APPOINTMENT_UNSUPPORTED");
  }
  const services = array(appointment.serviceType);
  const codings = array(object(services[0])?.coding);
  if (
    services.length !== 1 ||
    codings.length !== 1 ||
    object(codings[0])?.system !== mapping.serviceSystem ||
    object(codings[0])?.code !== mapping.serviceCode ||
    !["PT", "OT", "ST"].includes(mapping.serviceType)
  ) {
    return review("SERVICE_UNMAPPED");
  }
  try {
    if (
      !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+)$/.test(mapping.timeZone) ||
      mapping.timeZone.length > 80
    ) {
      return review("TIME_ZONE_INVALID");
    }
    new Intl.DateTimeFormat("en-US", { timeZone: mapping.timeZone });
  } catch {
    return review("TIME_ZONE_INVALID");
  }

  return {
    kind: "READY",
    patient: {
      externalId: patientId,
      firstName,
      lastName,
      dateOfBirth: patient.birthDate,
    },
    policy: {
      externalId: coverageId,
      payerId,
      payerName,
      memberId,
      relationship: "self",
      priority: order,
    },
    appointment: {
      externalId: appointmentId,
      scheduledAt: new Date(appointment.start).toISOString(),
      timeZone: mapping.timeZone,
      serviceType: mapping.serviceType,
    },
  };
}
