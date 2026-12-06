"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import {
  appointmentLabel,
  cancelAppointment,
  getAppointment,
  listAppointments,
  rescheduleAppointment,
  retireAppointmentSourceReview,
  clinicSchedule,
} from "../lib/appointments";
import type { Appointment, AppointmentPage } from "../lib/appointments";
import { getPatient, listPolicies } from "../lib/patients";
import type { Patient, Policy } from "../lib/patients";
import { LinkedCheck } from "./linked-check";
import { AppointmentBulkCheck } from "./appointment-bulk-check";
import { ScheduleFields } from "./appointment-form";
import { NewAppointment } from "./new-appointment";
import { SelectField } from "./select-field";
import "./workspace.css";
import "./patient.css";
import "./operations.css";

const services = {
  PT: "Physical therapy",
  OT: "Occupational therapy",
  ST: "Speech therapy",
};

function AppointmentState({ status }: { status: Appointment["status"] }) {
  return (
    <span className="operations-pill" data-state={status}>
      {status === "scheduled"
        ? "Scheduled"
        : status === "needs_review"
          ? "Source needs review"
          : "Cancelled"}
    </span>
  );
}

function AppointmentActions({
  clinic,
  appointment,
  policies,
  onChanged,
}: {
  clinic: Clinic;
  appointment: Appointment;
  policies: Policy[];
  onChanged: (appointment: Appointment) => void;
}) {
  const [mode, setMode] = useState<"cancel" | "reschedule" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const pending = useRef(false);

  async function mutate(operation: () => Promise<Appointment>) {
    if (pending.current || blocked || clinic.role === "viewer") return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = await operation();
      setMode(null);
      onChanged(updated);
    } catch (failure) {
      setBlocked(true);
      setError(
        failure instanceof ApiError && failure.status === 409
          ? "Appointment changed. Refresh before editing."
          : "Update not confirmed. Refresh before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function reschedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const policyId = String(data.get("policyId"));
    if (!policies.some((policy) => policy.id === policyId && policy.enabled)) {
      setError("Select an enabled policy.");
      return;
    }
    try {
      const schedule = clinicSchedule(
        String(data.get("scheduledAt")),
        String(data.get("timeZone")),
      );
      void mutate(() =>
        rescheduleAppointment(clinic.id, appointment.id, {
          ...schedule,
          policyId,
          revision: appointment.revision,
        }),
      );
    } catch {
      setError("Choose a valid, unambiguous clinic-local time and time zone.");
    }
  }

  if (appointment.status === "needs_review") {
    if (clinic.role !== "owner") {
      return (
        <p className="small">Ask the clinic owner to resolve this hold.</p>
      );
    }
    return (
      <div className="stack">
        {error && <p role="alert">{error}</p>}
        {mode === "cancel" ? (
          <>
            <p>
              Retire this local appointment only? This preserves its history and
              does not cancel the appointment in Healthie.
            </p>
            <button
              className="operations-danger"
              type="button"
              disabled={busy || blocked}
              onClick={() =>
                void mutate(() =>
                  retireAppointmentSourceReview(
                    clinic.id,
                    appointment.id,
                    appointment.revision,
                  ),
                )
              }
            >
              Confirm local retirement
            </button>
            <button type="button" disabled={busy} onClick={() => setMode(null)}>
              Back
            </button>
          </>
        ) : (
          <button
            className="operations-danger"
            type="button"
            disabled={blocked}
            onClick={() => setMode("cancel")}
          >
            Retire local appointment
          </button>
        )}
      </div>
    );
  }
  if (clinic.role === "viewer" || appointment.status !== "scheduled") {
    return null;
  }
  return (
    <div className="stack">
      {error && <p role="alert">{error}</p>}
      {mode === "cancel" ? (
        <>
          <p>Cancel this appointment? Its history will be preserved.</p>
          <button
            className="operations-danger"
            type="button"
            disabled={busy || blocked}
            onClick={() =>
              void mutate(() =>
                cancelAppointment(
                  clinic.id,
                  appointment.id,
                  appointment.revision,
                ),
              )
            }
          >
            Confirm cancellation
          </button>
        </>
      ) : mode === "reschedule" ? (
        <form className="stack" onSubmit={reschedule}>
          <ScheduleFields
            appointment={appointment}
            disabled={busy || blocked}
          />
          <div className="ds-field">
            <span>Enabled policy</span>
            <SelectField
              label="Enabled policy"
              name="policyId"
              defaultValue={
                policies.some(
                  (policy) =>
                    policy.enabled && policy.id === appointment.policyId,
                )
                  ? appointment.policyId
                  : ""
              }
              placeholder="Select a policy"
              required
              disabled={busy || blocked}
              options={policies
                .filter((policy) => policy.enabled)
                .map((policy) => ({
                  value: policy.id,
                  label: `${policy.payerName} · ${policy.maskedMemberId}`,
                }))}
            />
          </div>
          <button type="submit" disabled={busy || blocked}>
            Save new schedule
          </button>
        </form>
      ) : (
        <>
          <div className="operations-actions">
            <button
              type="button"
              disabled={blocked}
              onClick={() => setMode("reschedule")}
            >
              Reschedule
            </button>
            <button
              className="operations-danger"
              type="button"
              disabled={blocked}
              onClick={() => setMode("cancel")}
            >
              Cancel appointment
            </button>
          </div>
        </>
      )}
      {mode && (
        <button type="button" disabled={busy} onClick={() => setMode(null)}>
          Back
        </button>
      )}
    </div>
  );
}

function AppointmentDetail({
  clinic,
  appointment,
  onChanged,
  onClose,
}: {
  clinic: Clinic;
  appointment: Appointment;
  onChanged: (appointment: Appointment) => void;
  onClose: () => void;
}) {
  const [context, setContext] = useState<{
    patient: Patient;
    policies: Policy[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      getPatient(clinic.id, appointment.patientId, controller.signal),
      listPolicies(clinic.id, appointment.patientId, controller.signal),
    ])
      .then(([patient, policies]) => {
        if (!controller.signal.aborted) {
          setContext({ patient, policies: policies.policies });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinic.id, appointment.patientId]);

  return (
    <section
      className="worklist-card patient-panel"
      aria-label="Appointment detail"
    >
      <div className="operations-heading">
        <h3>Appointment details</h3>
        <button type="button" onClick={onClose}>
          Close appointment
        </button>
      </div>
      <div className="operations-summary">
        <div className="operations-heading">
          <h3>{appointmentLabel(appointment)}</h3>
          <AppointmentState status={appointment.status} />
        </div>
        {appointment.status === "needs_review" && (
          <p role="alert">
            The upstream appointment changed. The original schedule is retained
            for review; eligibility requests are blocked.
          </p>
        )}
        <dl className="operations-facts">
          <div>
            <dt>Clinic time zone</dt>
            <dd>{appointment.timeZone}</dd>
          </div>
          <div>
            <dt>Service</dt>
            <dd>{services[appointment.serviceType]}</dd>
          </div>
          <div>
            <dt>Service date</dt>
            <dd>{appointment.serviceDate}</dd>
          </div>
        </dl>
      </div>
      {failed ? (
        <p role="alert">Patient context unavailable. Refresh to retry.</p>
      ) : context ? (
        <>
          <div className="operations-section">
            <p className="small">Patient</p>
            <h3>
              {context.patient.firstName} {context.patient.lastName}
            </h3>
          </div>
          <AppointmentActions
            clinic={clinic}
            appointment={appointment}
            policies={context.policies}
            onChanged={onChanged}
          />
          {appointment.status === "scheduled" && (
            <LinkedCheck
              clinic={clinic}
              target={{ appointmentId: appointment.id }}
            />
          )}
        </>
      ) : (
        <output>Loading patient context…</output>
      )}
    </section>
  );
}

function AppointmentResults({
  clinic,
  cursor,
  serviceDate,
  previous,
  next,
  onNotice,
  selectedId,
  onSelect,
}: {
  clinic: Clinic;
  cursor: string | null;
  serviceDate: string;
  previous: (() => void) | undefined;
  next: (id: string) => void;
  onNotice: (message: string) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [page, setPage] = useState<AppointmentPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [detailError, setDetailError] = useState(false);
  const [reload, setReload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload requests a fresh list after a confirmed mutation.
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void listAppointments(clinic.id, cursor, controller.signal, serviceDate)
      .then((result) => {
        if (!controller.signal.aborted) setPage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinic.id, cursor, serviceDate, reload]);

  useEffect(() => {
    const controller = new AbortController();
    setSelected(null);
    setDetailError(false);
    if (selectedId) {
      void getAppointment(clinic.id, selectedId, controller.signal)
        .then((appointment) => {
          if (!controller.signal.aborted) setSelected(appointment);
        })
        .catch(() => {
          if (!controller.signal.aborted) setDetailError(true);
        });
    }
    return () => controller.abort();
  }, [clinic.id, selectedId]);

  if (failed) {
    return <p role="alert">Appointments unavailable. Refresh to retry.</p>;
  }
  if (!page) return <output>Loading appointments…</output>;
  return (
    <>
      {selectedId && detailError && (
        <section className="worklist-card patient-panel">
          <p role="alert">
            Appointment unavailable. Refresh or return to the list.
          </p>
          <button type="button" onClick={() => onSelect(null)}>
            Close appointment
          </button>
        </section>
      )}
      {selectedId && !detailError && selected?.id !== selectedId && (
        <output>Loading appointment…</output>
      )}
      {selected && selected.id === selectedId && (
        <AppointmentDetail
          key={selected.id + ":" + selected.revision}
          clinic={clinic}
          appointment={selected}
          onChanged={(updated) => {
            setSelected(updated);
            onNotice(
              updated.status === "cancelled"
                ? selected.status === "needs_review"
                  ? "Local appointment retired. Healthie was not changed."
                  : "Appointment cancelled."
                : "Appointment rescheduled.",
            );
            setReload((value) => value + 1);
          }}
          onClose={() => onSelect(null)}
        />
      )}
      <section className="worklist-card" aria-label="Appointment list">
        <div className="worklist-title">
          <h3>Scheduled visits</h3>
          <span>{page.appointments.length} on this page</span>
        </div>
        {page.appointments.length === 0 ? (
          <div className="verification-empty">
            <h3>
              {serviceDate ? "No visits on this date." : "No appointments yet."}
            </h3>
            <p>
              {serviceDate
                ? "Choose a different date or view all dates."
                : "Schedule a visit when the patient and insurance are ready."}
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Patient</th>
                  <th scope="col">Appointment</th>
                  <th scope="col">Time zone</th>
                  <th scope="col">Service</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {page.appointments.map((appointment) => (
                  <tr
                    key={appointment.id}
                    data-selected={selectedId === appointment.id}
                  >
                    <td>{appointment.patientName}</td>
                    <td>
                      <button
                        type="button"
                        aria-expanded={selectedId === appointment.id}
                        onClick={() => onSelect(appointment.id)}
                      >
                        {appointmentLabel(appointment)}
                      </button>
                    </td>
                    <td>{appointment.timeZone}</td>
                    <td>{services[appointment.serviceType]}</td>
                    <td>
                      <AppointmentState status={appointment.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <AppointmentBulkCheck
          clinic={clinic}
          appointments={page.appointments}
        />
        <div className="workspace-pagination">
          <button type="button" disabled={!previous} onClick={previous}>
            Previous
          </button>
          <span>{page.appointments.length} on this page</span>
          <button
            type="button"
            disabled={!page.nextCursor}
            onClick={() => {
              if (page.nextCursor) next(page.nextCursor);
            }}
          >
            Next
          </button>
        </div>
      </section>
    </>
  );
}

export function AppointmentWorkspace({
  clinic,
  selected,
  onSelect,
}: {
  clinic: Clinic;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [serviceDate, setServiceDate] = useState("");
  const cursor = cursors.at(-1) ?? null;

  function refresh() {
    setCursors([null]);
    setRevision((value) => value + 1);
  }

  return (
    <div className="verification-workspace">
      <header className="workspace-heading">
        <div>
          <p className="eyebrow">CLINIC SCHEDULE</p>
          <h2>Appointments</h2>
          <p className="small">Manage upcoming and historical visits.</p>
        </div>
        <div className="workspace-actions">
          {clinic.role !== "viewer" && (
            <button
              type="button"
              className="directory-primary"
              onClick={() => setCreating(true)}
            >
              New appointment
            </button>
          )}
          <button type="button" onClick={refresh}>
            Refresh
          </button>
        </div>
      </header>
      <div className="directory-search">
        <label>
          Visit date
          <input
            type="date"
            value={serviceDate}
            onChange={(event) => {
              setServiceDate(event.target.value);
              onSelect(null);
              setNotice("");
              refresh();
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            setServiceDate("");
            onSelect(null);
            setNotice("");
            refresh();
          }}
        >
          All dates
        </button>
      </div>
      {notice && <output className="profile-notice">{notice}</output>}
      {creating && clinic.role !== "viewer" && (
        <NewAppointment
          clinic={clinic}
          onClose={() => setCreating(false)}
          onCreated={(appointment) => {
            setCreating(false);
            setServiceDate(appointment.serviceDate);
            setNotice(
              "Appointment scheduled: " + appointmentLabel(appointment),
            );
            refresh();
          }}
        />
      )}
      <AppointmentResults
        key={clinic.id + ":" + revision + ":" + cursor}
        clinic={clinic}
        cursor={cursor}
        serviceDate={serviceDate}
        previous={
          cursors.length > 1
            ? () => setCursors((items) => items.slice(0, -1))
            : undefined
        }
        next={(value) => setCursors((items) => [...items, value])}
        onNotice={setNotice}
        selectedId={selected}
        onSelect={onSelect}
      />
    </div>
  );
}
