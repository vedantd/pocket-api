"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Clinic } from "../lib/api";
import {
  appointmentLabel,
  createAppointment,
  clinicSchedule,
  localAppointmentTime,
} from "../lib/appointments";
import type { Appointment } from "../lib/appointments";
import type { Patient, Policy } from "../lib/patients";
import type { ServiceType } from "../lib/verifications";

export function ScheduleFields({ appointment }: { appointment?: Appointment }) {
  return (
    <>
      <label>
        Appointment date and time (clinic local)
        <input
          type="datetime-local"
          name="scheduledAt"
          defaultValue={
            appointment
              ? localAppointmentTime(
                  appointment.scheduledAt,
                  appointment.timeZone,
                )
              : undefined
          }
          required
        />
      </label>
      <label>
        Clinic time zone
        <select
          name="timeZone"
          defaultValue={appointment?.timeZone ?? "America/New_York"}
        >
          {Array.from(
            new Set([
              appointment?.timeZone ?? "UTC",
              "UTC",
              "America/New_York",
              "America/Chicago",
              "America/Denver",
              "America/Los_Angeles",
            ]),
          ).map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </select>
      </label>
      <p className="small">
        Enter the time as it appears at the clinic. Choose the correct time
        zone.
      </p>
    </>
  );
}

export function AppointmentForm({
  clinic,
  patient,
  policies,
  onCreated,
  onLockChange,
}: {
  clinic: Clinic;
  patient: Patient;
  policies: Policy[];
  onCreated?: (appointment: Appointment) => void;
  onLockChange?: (locked: boolean) => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [created, setCreated] = useState<Appointment | null>(null);
  const enabled = policies.filter((policy) => policy.enabled);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || blocked || clinic.role === "viewer") return;
    const data = new FormData(event.currentTarget);
    const policyId = String(data.get("policyId"));
    const serviceType = String(data.get("serviceType"));
    if (
      !enabled.some((policy) => policy.id === policyId) ||
      !["PT", "OT", "ST"].includes(serviceType)
    ) {
      setError("Choose an enabled policy and service type.");
      return;
    }
    let schedule: ReturnType<typeof clinicSchedule>;
    try {
      schedule = clinicSchedule(
        String(data.get("scheduledAt")),
        String(data.get("timeZone")),
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Choose a valid local date and time.",
      );
      return;
    }
    pending.current = true;
    setBusy(true);
    onLockChange?.(true);
    setError("");
    try {
      const result = await createAppointment(clinic.id, {
        ...schedule,
        patientId: patient.id,
        policyId,
        serviceType: serviceType as ServiceType,
      });
      setCreated(result);
      onCreated?.(result);
    } catch {
      setBlocked(true);
      setError(
        "Appointment not confirmed. Close this form and review appointments before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
      onLockChange?.(false);
    }
  }

  if (clinic.role === "viewer" || enabled.length === 0) return null;
  return (
    <section className="stack" aria-label="Schedule appointment">
      <h3>Schedule appointment</h3>
      {created ? (
        <>
          <output className="selection">
            Scheduled: {appointmentLabel(created)} ({created.timeZone})
          </output>
          <button type="button" onClick={() => setCreated(null)}>
            Schedule another
          </button>
        </>
      ) : (
        <form className="stack" onSubmit={submit}>
          <fieldset disabled={busy || blocked}>
            <label>
              Appointment policy
              <select name="policyId" required>
                {enabled.map((policy) => (
                  <option key={policy.id} value={policy.id}>
                    {policy.payerName} · {policy.maskedMemberId} ·{" "}
                    {policy.priority}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Appointment service
              <select name="serviceType">
                <option value="PT">Physical therapy</option>
                <option value="OT">Occupational therapy</option>
                <option value="ST">Speech therapy</option>
              </select>
            </label>
            <ScheduleFields />
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={busy || blocked}>
            {busy ? "Scheduling…" : "Schedule appointment"}
          </button>
        </form>
      )}
    </section>
  );
}
