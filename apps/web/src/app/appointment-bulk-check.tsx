"use client";

import { useRef, useState } from "react";
import type { Clinic } from "../lib/api";
import { appointmentLabel } from "../lib/appointments";
import type { AppointmentListItem } from "../lib/appointments";
import { MAX_BULK_CHECKS, submitBulkVerifications } from "../lib/verifications";
import type {
  BulkVerificationItem,
  BulkVerificationResult,
} from "../lib/verifications";

interface BatchItem {
  appointment: AppointmentListItem;
  request: BulkVerificationItem;
}

export function AppointmentBulkCheck({
  clinic,
  appointments,
}: {
  clinic: Clinic;
  appointments: AppointmentListItem[];
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [attempt, setAttempt] = useState<BatchItem[] | null>(null);
  const [results, setResults] = useState<BulkVerificationResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef(false);
  const eligible = appointments.filter((item) => item.status === "scheduled");
  const chosen = eligible.filter((item) => selected.includes(item.id));

  async function send(batch: BatchItem[]) {
    if (pending.current || clinic.role === "viewer") return;
    pending.current = true;
    setBusy(true);
    setError(false);
    setAttempt(batch);
    try {
      const response = await submitBulkVerifications(
        clinic.id,
        batch.map((item) => item.request),
      );
      setResults(response);
    } catch {
      // The server may have committed some requests. Keep the original keys
      // and inputs for explicit replay; never silently start a new batch.
      setError(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function start() {
    if (attempt || !chosen.length || chosen.length > MAX_BULK_CHECKS) return;
    void send(
      chosen.map((appointment) => ({
        appointment,
        request: {
          idempotencyKey: crypto.randomUUID(),
          input: {
            appointmentId: appointment.id,
            kind: "COVERAGE",
            priority: "NORMAL",
          },
        },
      })),
    );
  }

  if (clinic.role === "viewer" || (!eligible.length && !attempt)) return null;
  const accepted = results?.filter(
    (item) => item.outcome === "ACCEPTED",
  ).length;
  return (
    <section className="stack" aria-label="Bulk eligibility checks">
      <div className="worklist-title">
        <h3>Check appointment eligibility</h3>
        <span>Up to {MAX_BULK_CHECKS} visits per batch</span>
      </div>
      <p className="small">
        Select scheduled visits on this page. Checks use the current saved
        patient and insurance policy. Demo coverage is simulated.
      </p>
      {!attempt && (
        <>
          <div className="workspace-actions">
            <button
              type="button"
              onClick={() =>
                setSelected(eligible.slice(0, MAX_BULK_CHECKS).map((a) => a.id))
              }
            >
              Select up to 20 visits
            </button>
            <button type="button" onClick={() => setSelected([])}>
              Clear selection
            </button>
          </div>
          <div className="bulk-visit-list">
            {eligible.map((appointment) => {
              const checked = selected.includes(appointment.id);
              return (
                <label key={appointment.id} className="bulk-visit-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && chosen.length >= MAX_BULK_CHECKS}
                    onChange={(event) =>
                      setSelected((previous) =>
                        event.target.checked
                          ? [...previous, appointment.id]
                          : previous.filter((id) => id !== appointment.id),
                      )
                    }
                  />
                  <span>
                    {appointment.patientName} · {appointmentLabel(appointment)}
                  </span>
                </label>
              );
            })}
          </div>
          <button
            type="button"
            className="directory-primary"
            disabled={!chosen.length}
            onClick={start}
          >
            Run eligibility checks ({chosen.length})
          </button>
        </>
      )}
      {busy && <output>Submitting {attempt?.length} checks…</output>}
      {error && attempt && (
        <>
          <p role="alert">
            Batch submission was not confirmed. Some checks may already exist.
            Retry the same batch before leaving this page.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void send(attempt)}
          >
            Retry same batch
          </button>
        </>
      )}
      {results && attempt && (
        <>
          <output>
            {accepted} accepted · {results.length - (accepted ?? 0)} not
            accepted. Open Eligibility checks to follow processing and results.
          </output>
          <div className="bulk-visit-list">
            {attempt.map((item) => {
              const result = results.find(
                (value) => value.idempotencyKey === item.request.idempotencyKey,
              );
              return (
                <div
                  key={item.request.idempotencyKey}
                  className="bulk-visit-option"
                >
                  <span>{item.appointment.patientName}</span>
                  <span>
                    {result?.outcome === "ACCEPTED"
                      ? "Accepted"
                      : result?.reason === "CONFLICT"
                        ? "Existing check or changed context"
                        : "Not accepted — review visit"}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="small">
            Accepted means submitted, not active insurance. Review each
            completed result in the worklist.
          </p>
        </>
      )}
    </section>
  );
}
