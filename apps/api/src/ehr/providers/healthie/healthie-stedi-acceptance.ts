import { STEDI_SANDBOX_FIXTURE } from "../../../verifications/stedi-synthetic-fixture";
import { prepareHealthieImportWithMapping } from "./healthie-import-plan";
import { healthieMappingCandidates } from "./healthie-mapping-confirmation";
import type { HealthieReadBatch } from "./healthie-read-check";

type Batch = Extract<HealthieReadBatch, { kind: "BATCH" }>;

export type StediFixtureAcceptance =
  | { kind: "READY"; eligibleAppointments: number }
  | { kind: "REVIEW"; reason: "FIXTURE_NOT_IMPORTABLE" };

// Check real returned shape using the actual importer preflight, without
// inventing any persisted mapping, making a payer request or exposing IDs.
export async function assessHealthieStediFixture(
  batch: Batch,
  now: Date,
  expectedServiceDate: string,
  timeZone: string,
): Promise<StediFixtureAcceptance> {
  const review = { kind: "REVIEW", reason: "FIXTURE_NOT_IMPORTABLE" } as const;
  const candidates = healthieMappingCandidates(batch);
  if (
    candidates.kind !== "CANDIDATES" ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(expectedServiceDate)
  ) {
    return review;
  }
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return review;
  }
  let eligibleAppointments = 0;
  for (const appointment of batch.appointments) {
    const plan = await prepareHealthieImportWithMapping(
      batch.patient,
      batch.policies,
      appointment,
      now,
      async (input) => ({
        kind: "MAPPED",
        eligibilityProvider: "stedi",
        mapping: {
          ...input,
          payerId: STEDI_SANDBOX_FIXTURE.payerId,
          payerName: "Synthetic UHC",
          // Structural preflight only, not an inferred clinical discipline.
          serviceType: "PT",
          timeZone,
        },
      }),
      true,
    );
    if (plan.kind !== "READY") continue;
    const parts = formatter.formatToParts(
      new Date(plan.visit.appointment.scheduledAt),
    );
    const value = (type: string) => parts.find((p) => p.type === type)?.value;
    const date = [value("year"), value("month"), value("day")].join("-");
    if (date === expectedServiceDate) eligibleAppointments++;
  }
  return eligibleAppointments > 0
    ? { kind: "READY", eligibleAppointments }
    : review;
}
