import type { EhrMapping } from "./r4-visit";

const serviceSystem = "https://example.invalid/rehab-service";

export const demoMapping: EhrMapping = {
  payerReference: "Organization/synthetic-payer",
  payerId: "MOCK",
  payerName: "Synthetic mock payer",
  serviceSystem,
  serviceCode: "physical-therapy",
  serviceType: "PT",
  timeZone: "America/New_York",
};

// Deterministic synthetic fixture. The service date, not a caller-provided
// patient identifier, selects the appointment. UTC instants are explicit.
export function demoVisit(serviceDate: string) {
  return {
    patient: {
      resourceType: "Patient",
      id: "demo-patient",
      active: true,
      name: [{ use: "official", given: ["Synthetic"], family: "Demo" }],
      birthDate: "1990-02-28",
    },
    coverage: {
      resourceType: "Coverage",
      id: "demo-coverage",
      status: "active",
      beneficiary: { reference: "Patient/demo-patient" },
      subscriber: { reference: "Patient/demo-patient" },
      subscriberId: "TEST-ACTIVE",
      relationship: {
        coding: [
          {
            system:
              "http://terminology.hl7.org/CodeSystem/subscriber-relationship",
            code: "self",
          },
        ],
      },
      payor: [{ reference: "Organization/synthetic-payer" }],
      order: 1,
    },
    appointment: {
      resourceType: "Appointment",
      id: "demo-visit-" + serviceDate,
      status: "booked",
      start: serviceDate + "T15:00:00Z",
      end: serviceDate + "T15:30:00Z",
      serviceType: [
        { coding: [{ system: serviceSystem, code: "physical-therapy" }] },
      ],
      participant: [
        { actor: { reference: "Patient/demo-patient" }, status: "accepted" },
      ],
    },
  };
}
