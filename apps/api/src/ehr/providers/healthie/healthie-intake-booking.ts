import type { TenantDatabase } from "../../../database/tenant-database";
import {
  dispatchHealthieIntakeBookingOnce,
  reconcileHealthieIntakeBooking,
} from "./healthie.client";
import { readHealthieConnectionScope } from "./healthie-context";
import { createHealthieSandboxCredentialResolver } from "./healthie-credential";
import { allowIntakeStediSandbox } from "./healthie-intake-fixture";
import { HealthieIntakeBookingStore } from "./healthie-intake-booking-store";

// Internal staff-approved operation. The authenticated caller must explicitly
// select the appointment and its revision, start and duration. No automatic
// booking as a side effect of intake submission or eligibility verification.
export async function exportHealthieIntakeBooking(
  tenant: TenantDatabase,
  actor: string,
  org: string,
  connectionId: string,
  selection: {
    appointmentId: string;
    verificationId: string;
    revision: number;
    startsAt: string;
    durationMinutes: number;
  },
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
) {
  const scope = await readHealthieConnectionScope(
    tenant,
    actor,
    org,
    connectionId,
  );
  const credential = await createHealthieSandboxCredentialResolver(env)(
    org,
    scope.credentialReference,
  );
  const type = env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID;
  if (
    !credential ||
    (env.COVERAGE_PROVIDER === "stedi-sandbox" &&
      !allowIntakeStediSandbox(env)) ||
    env.HEALTHIE_INTAKE_WRITE_ENABLED !== "true" ||
    env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED !== "true" ||
    env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED !== "true" ||
    env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID !== scope.externalOrganizationId ||
    !type ||
    !/^[A-Za-z0-9.-]{1,64}$/.test(type)
  ) {
    return { kind: "REVIEW", reason: "SCOPE_UNCONFIRMED" } as const;
  }

  const store = new HealthieIntakeBookingStore(
    tenant,
    allowIntakeStediSandbox(env),
  );
  const reservation = await store.reserve(
    actor,
    org,
    scope,
    selection.appointmentId,
    type,
    selection.startsAt,
    selection.durationMinutes,
    selection.revision,
    selection.verificationId,
  );
  if (reservation.kind === "LINKED") return reservation;
  try {
    const result =
      reservation.kind === "DISPATCH"
        ? await dispatchHealthieIntakeBookingOnce(
            env,
            reservation.input,
            transport,
          )
        : await reconcileHealthieIntakeBooking(
            env,
            reservation.input,
            transport,
          );
    if (
      result.kind === "CONFIRMED" &&
      (await store.confirm(
        actor,
        org,
        scope,
        reservation.input.operationId,
        result.externalAppointmentId,
      ))
    ) {
      return {
        kind: "LINKED",
        externalAppointmentId: result.externalAppointmentId,
      } as const;
    }
  } catch {
    // The reservation must survive even if the provider committed before
    // a timeout, or the local appointment was changed while I/O was active.
  }
  await store.markReview(actor, org, scope, reservation.input.operationId);
  return { kind: "REVIEW", reason: "WRITE_UNCONFIRMED" } as const;
}
