"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Clinic } from "../lib/api";
import { clinicSchedule, localAppointmentTime } from "../lib/appointments";
import {
  bookIntake,
  captureIntake,
  intakeReadiness,
  intakeSlots,
  intakeStatus,
  prepareIntake,
  writeIntakeSummary,
} from "../lib/intake";
import type {
  IntakeCapture,
  IntakeReadiness,
  IntakeSlot,
  IntakeStatus,
} from "../lib/intake";
import { SelectField } from "./select-field";
import "./workspace.css";
import "./intake.css";

const zone = "America/New_York";
const slotLabel = (start: string) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  }).format(new Date(start));

const stageLabels: Record<string, string> = {
  NOT_STARTED: "Not started",
  RESERVED: "Confirmation pending",
  NEEDS_RECONCILIATION: "Needs review",
  CONFIRMED: "Confirmed in Healthie",
  QUEUED: "Queued",
  PROCESSING: "Checking coverage",
  COMPLETED: "Check complete",
  FAILED: "Check failed",
  NEEDS_REVIEW: "Needs review",
};
const stageLabel = (state: string) => stageLabels[state] ?? state;

function defaultDay() {
  return localAppointmentTime(
    new Date(Date.now() + 86400000).toISOString(),
    zone,
  ).slice(0, 10);
}

export function IntakeWorkspace({
  clinic,
  selected,
  onSelect,
}: {
  clinic: Clinic;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [ready, setReady] = useState<IntakeReadiness | null>(null);
  const [status, setStatus] = useState<IntakeStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [day, setDay] = useState(defaultDay);
  const [slots, setSlots] = useState<IntakeSlot[] | null>(null);
  const [slot, setSlot] = useState<IntakeSlot | null>(null);
  const [member, setMember] = useState("TEST-ACTIVE");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [approved, setApproved] = useState(false);
  const [capturePending, setCapturePending] = useState<IntakeCapture | null>(
    null,
  );
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void intakeReadiness(clinic.id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setReady(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setReady({ kind: "UNAVAILABLE" });
      });
    return () => controller.abort();
  }, [clinic.id]);

  useEffect(() => {
    setStatus(null);
    setStatusFailed(false);
    setApproved(false);
    if (!selected || ready?.kind !== "READY") return;
    const controller = new AbortController();
    let reading = false;
    async function refresh() {
      if (!selected || reading || controller.signal.aborted) return;
      reading = true;
      try {
        const result = await intakeStatus(
          clinic.id,
          selected,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setStatus(result);
          setStatusFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setStatusFailed(true);
      } finally {
        reading = false;
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [clinic.id, selected, ready?.kind]);

  async function run(label: string, operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch {
      setError(
        "The operation was not confirmed. Check the persisted status before continuing; do not create another patient.",
      );
    } finally {
      pending.current = false;
      setBusy("");
    }
  }

  function loadSlots(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSlot(null);
    setSlots(null);
    void run("Finding available visits", async () => {
      const start = clinicSchedule(day + "T00:00", zone).scheduledAt;
      const from = Math.max(Date.parse(start), Date.now() + 1000);
      const end = Date.parse(start) + 86400000;
      if (from >= end) {
        setError("Choose a future day.");
        return;
      }
      const result = await intakeSlots(
        clinic.id,
        new Date(from).toISOString(),
        new Date(end).toISOString(),
      );
      if (result.kind !== "SLOTS") {
        setError("Healthie availability could not be confirmed.");
        return;
      }
      setSlots(result.slots);
    });
  }

  function startCapture(input: IntakeCapture) {
    setCapturePending(input);
    void run("Saving intake and starting verification", async () => {
      const captured = await captureIntake(clinic.id, input);
      setCapturePending(null);
      onSelect(captured.appointmentId);
      const result = await prepareIntake(clinic.id, captured.appointmentId);
      setNotice(
        result.kind === "COVERAGE_SUBMITTED"
          ? "Intake saved. Coverage verification submitted."
          : "Intake saved. Review the integration stages before continuing.",
      );
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!slot || capturePending || pending.current) return;
    const data = new FormData(event.currentTarget);
    startCapture({
      requestId: crypto.randomUUID(),
      firstName: stedi ? "Jane" : String(data.get("firstName") ?? "").trim(),
      dateOfBirth: stedi ? "1971-01-01" : String(data.get("dateOfBirth") ?? ""),
      memberId: stedi ? "UHC123456" : member,
      startsAt: slot.startsAt,
      durationMinutes: slot.durationMinutes,
    });
  }

  const stedi = ready?.kind === "READY" && ready.mode === "STEDI_SANDBOX";
  const verified =
    status?.contextCurrent &&
    status.verification?.executionState === "COMPLETED";
  const canBook = verified && status?.booking !== "CONFIRMED" && !statusFailed;
  const canSummarize =
    verified &&
    status?.booking === "CONFIRMED" &&
    status.summary !== "CONFIRMED" &&
    !statusFailed &&
    ready?.kind === "READY" &&
    ready.summaryEnabled;

  return (
    <div className="verification-workspace intake-workspace">
      <header className="workspace-heading">
        <div>
          <p className="eyebrow">FRONT DESK</p>
          <h2>Patient intake</h2>
          <p className="small">
            Capture once. Verify insurance and book directly in Healthie.
          </p>
        </div>
        {selected && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => {
              setNotice("");
              setError("");
              setSlot(null);
              setSlots(null);
              onSelect(null);
            }}
          >
            New intake
          </button>
        )}
      </header>
      <div className="intake-demo-note">
        <strong>Synthetic sandbox</strong>
        <span>
          {stedi
            ? "Published synthetic patient · Stedi test API, not live payer coverage."
            : "Use fictional patients only. Eligibility is simulated locally."}
        </span>
      </div>
      {ready === null ? (
        <output>Checking intake availability…</output>
      ) : ready.kind !== "READY" ? (
        <section className="worklist-card intake-panel">
          <h3>Intake is not enabled for this clinic</h3>
          <p className="small">
            Ask an administrator to configure the isolated Healthie demo.
          </p>
        </section>
      ) : (
        <>
          {error && (
            <p className="intake-error" role="alert">
              {error}
            </p>
          )}
          {notice && <output className="intake-notice">{notice}</output>}
          {busy && <output aria-live="polite">{busy}…</output>}
          {selected ? (
            status ? (
              <div className="intake-grid">
                <section className="worklist-card intake-panel stack">
                  <div>
                    <p className="eyebrow">INTAKE PROGRESS</p>
                    <h3>Initial physical therapy visit</h3>
                    <p className="small">
                      {slotLabel(status.startsAt)} Eastern ·{" "}
                      {status.durationMinutes} minutes
                    </p>
                  </div>
                  <ol className="intake-timeline">
                    {[
                      ["Patient record", status.patient],
                      ["Insurance policy", status.policy],
                      [
                        "Eligibility verification",
                        status.verification?.executionState ?? "NOT_STARTED",
                      ],
                      ["Appointment booking", status.booking],
                      ["Chart summary", status.summary],
                    ].map(([label, state]) => (
                      <li key={label} data-state={state}>
                        <span className="intake-step-dot" aria-hidden="true" />
                        <div>
                          <strong>{label}</strong>
                          <p className="small">
                            {stageLabel(state ?? "NOT_STARTED")}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                  {!status.verification && (
                    <button
                      type="button"
                      className="directory-primary"
                      disabled={!!busy || statusFailed}
                      onClick={() =>
                        void run("Continuing intake", async () => {
                          const result = await prepareIntake(
                            clinic.id,
                            selected,
                          );
                          setNotice(
                            result.kind === "COVERAGE_SUBMITTED"
                              ? "Coverage verification submitted."
                              : "Intake needs review.",
                          );
                        })
                      }
                    >
                      Continue / reconcile intake
                    </button>
                  )}
                </section>
                <section className="worklist-card intake-panel stack">
                  <h3>Review and confirm</h3>
                  {statusFailed && (
                    <p role="alert">Status unavailable. Actions are paused.</p>
                  )}
                  <div className="intake-result">
                    <span className="small">
                      {stedi
                        ? "Stedi sandbox coverage result"
                        : "Simulated coverage result"}
                    </span>
                    <strong>
                      {status.verification?.executionState === "COMPLETED"
                        ? status.verification.coverageState
                        : (status.verification
                          ? stageLabel(status.verification.executionState)
                          : "Not submitted")}
                    </strong>
                    <p className="small">
                      Not a payer determination or guarantee of payment.
                    </p>
                  </div>
                  {status.verification?.executionState === "NEEDS_REVIEW" && (
                    <div className="intake-review-note" role="status">
                      <strong>Coverage could not be confirmed</strong>
                      <p className="small">
                        The response did not establish coverage for this visit.
                        Booking and chart writeback remain paused until coverage
                        is verified.
                      </p>
                    </div>
                  )}
                  {status.verification && !status.contextCurrent && (
                    <p role="alert">
                      Clinical context changed. This check is historical.
                    </p>
                  )}
                  {status.booking === "CONFIRMED" ? (
                    <p className="intake-notice">
                      Appointment confirmed in Healthie.
                    </p>
                  ) : (
                    <>
                      <label className="intake-approval">
                        <input
                          type="checkbox"
                          checked={approved}
                          disabled={!canBook || !!busy}
                          onChange={(event) =>
                            setApproved(event.currentTarget.checked)
                          }
                        />
                        I reviewed the coverage result and confirm this visit.
                      </label>
                      <button
                        className="directory-primary"
                        type="button"
                        disabled={!canBook || !approved || !!busy}
                        onClick={() =>
                          void run("Confirming Healthie booking", async () => {
                            await bookIntake(clinic.id, selected, status);
                            setApproved(false);
                          })
                        }
                      >
                        {status.booking === "NOT_STARTED"
                          ? "Confirm booking"
                          : "Reconcile booking"}
                      </button>
                    </>
                  )}
                  {status.summary === "CONFIRMED" ? (
                    <p className="intake-notice">
                      Private chart summary saved.
                    </p>
                  ) : (
                    <button
                      type="button"
                      disabled={!canSummarize || !!busy}
                      onClick={() =>
                        void run("Writing chart summary", async () => {
                          if (!status.verification) return;
                          await writeIntakeSummary(
                            clinic.id,
                            status.verification.id,
                          );
                        })
                      }
                    >
                      {status.summary === "NOT_STARTED"
                        ? "Save verification to chart"
                        : "Reconcile chart summary"}
                    </button>
                  )}
                </section>
              </div>
            ) : (
              <output>
                {statusFailed
                  ? "Intake status unavailable."
                  : "Loading intake…"}
              </output>
            )
          ) : (
            <div className="intake-grid">
              <section className="worklist-card intake-panel stack">
                <h3>Patient and insurance</h3>
                <form className="stack" onSubmit={submit}>
                  <fieldset disabled={!!busy || !!capturePending}>
                    <label>
                      First name
                      <input
                        name="firstName"
                        required
                        pattern="[A-Za-z]{1,40}"
                        maxLength={40}
                        placeholder="Avery"
                        {...(stedi ? { value: "Jane", readOnly: true } : {})}
                      />
                    </label>
                    <label>
                      Last name
                      <input value={stedi ? "Doe" : "Demo"} readOnly />
                    </label>
                    <label>
                      Date of birth
                      <input
                        name="dateOfBirth"
                        type="date"
                        min="1900-01-01"
                        max={new Date().toISOString().slice(0, 10)}
                        required
                        {...(stedi
                          ? { value: "1971-01-01", readOnly: true }
                          : {})}
                      />
                    </label>
                    {stedi ? (
                      <div className="intake-result">
                        <strong>UnitedHealthcare</strong>
                        <span className="small">
                          Published test member · UHC123456
                        </span>
                      </div>
                    ) : (
                      <div className="ds-field">
                        <span>Insurance scenario</span>
                        <SelectField
                          label="Insurance scenario"
                          value={member}
                          onValueChange={setMember}
                          disabled={!!busy || !!capturePending}
                          options={[
                            { value: "TEST-ACTIVE", label: "Active coverage" },
                            {
                              value: "TEST-INACTIVE",
                              label: "Inactive coverage",
                            },
                            {
                              value: "TEST-UNKNOWN",
                              label: "Unknown coverage",
                            },
                            { value: "TEST-UNCERTAIN", label: "Needs review" },
                          ]}
                        />
                      </div>
                    )}
                    <p className="small">
                      {stedi ? "Stedi test fixture" : "Synthetic payer"} ·
                      Primary policy · Self subscriber
                    </p>
                  </fieldset>
                  {slot && (
                    <div className="intake-result">
                      <strong>{slotLabel(slot.startsAt)} Eastern</strong>
                      <span className="small">
                        Proposed visit · {slot.durationMinutes} minutes · Not
                        booked yet
                      </span>
                    </div>
                  )}
                  {capturePending ? (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => startCapture(capturePending)}
                    >
                      Recover saved intake
                    </button>
                  ) : (
                    <button
                      className="directory-primary"
                      type="submit"
                      disabled={!slot || !!busy}
                    >
                      Save intake and verify insurance
                    </button>
                  )}
                </form>
              </section>
              <section className="worklist-card intake-panel stack">
                <div>
                  <h3>Choose a proposed visit</h3>
                  <p className="small">
                    Physical therapy · In person · Eastern time
                  </p>
                </div>
                <form className="stack" onSubmit={loadSlots}>
                  <label>
                    Visit date
                    <input
                      type="date"
                      value={day}
                      min={localAppointmentTime(
                        new Date().toISOString(),
                        zone,
                      ).slice(0, 10)}
                      onChange={(event) => {
                        setDay(event.currentTarget.value);
                        setSlots(null);
                        setSlot(null);
                      }}
                      disabled={!!busy || !!capturePending}
                      required
                    />
                  </label>
                  <button type="submit" disabled={!!busy || !!capturePending}>
                    Find Healthie availability
                  </button>
                </form>
                {slots?.length === 0 && (
                  <p className="intake-empty">
                    No available visits on this date. Choose another date and
                    search again.
                  </p>
                )}
                <div className="intake-slots">
                  {slots?.map((item) => (
                    <button
                      key={item.startsAt}
                      type="button"
                      aria-pressed={slot?.startsAt === item.startsAt}
                      disabled={!!busy || !!capturePending}
                      onClick={() => setSlot(item)}
                    >
                      {slotLabel(item.startsAt)}
                      <span className="small">
                        {slot?.startsAt === item.startsAt ? "Selected · " : ""}
                        {item.durationMinutes} min
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
