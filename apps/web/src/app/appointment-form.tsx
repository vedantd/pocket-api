"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Clinic } from "../lib/api";
import {
  appointmentLabel,
  createAppointment,
  utcSchedule,
} from "../lib/appointments";
import type { Appointment } from "../lib/appointments";
import type { Patient, Policy } from "../lib/patients";
import type { ServiceType } from "../lib/verifications";

export function ScheduleFields({
  appointment,
}: {
  appointment?: Appointment;
}) {
  return (
    <>
      <label>
        Appointment date and time (UTC)
        <input
          type="datetime-local"
          name="scheduledAt"
          defaultValue={appointment?.scheduledAt.slice(0, 16)}
          required
        />
      </label>
      <label>
        Clinic time zone
        <select name="timeZone" defaultValue={appointment?.timeZone ?? "UTC"}>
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
        Enter a UTC instant. The selected time zone determines the local service
        date.
      </p>
    </>
  );
}

export function AppointmentForm({
  clinic,
  patient,
  policies,
}: {
  clinic: Clinic;
  patient: Patient;
  policies: Policy[];
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Appointment | null>(null);
  const enabled = policies.filter((policy) => policy.enabled);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || clinic.role === "viewer") return;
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
    let schedule: ReturnType<typeof utcSchedule>;
    try {
      schedule = utcSchedule(
        String(data.get("scheduledAt")),
        String(data.get("timeZone")),
      );
    } catch {
      setError("Choose a valid UTC date, time and time zone.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await createAppointment(clinic.id, {
        ...schedule,
        patientId: patient.id,
        policyId,
        serviceType: serviceType as ServiceType,
      });
      setCreated(result);
    } catch {
      setError(
        "Appointment not confirmed. Review appointments before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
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
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={busy}>
            {busy ? "Scheduling…" : "Schedule appointment"}
          </button>
        </form>
      )}
    </section>
  );
}
