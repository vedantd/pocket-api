"use client";

import { useEffect, useState } from "react";
import type { Clinic } from "../lib/api";
import {
  appointmentLabel,
  listAppointments,
  localAppointmentTime,
} from "../lib/appointments";
import type { AppointmentPage } from "../lib/appointments";
import { fetchMetrics, fetchWorklist, statusLabel } from "../lib/verifications";
import type { Metrics, WorklistPage } from "../lib/verifications";
import type { WorkspaceView } from "../lib/workspace-route";
import { VerificationDetailPanel } from "./verification-detail";
import { VerificationStatus } from "./verification-status";
import "./today.css";

type Data = {
  metrics: Metrics;
  review: WorklistPage;
  failed: WorklistPage;
  appointments: AppointmentPage;
};

function TodayContent({
  clinic,
  onNavigate,
}: {
  clinic: Clinic;
  onNavigate: (view: WorkspaceView) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [date, setDate] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        // The organization has no configured timezone yet; use an explicit
        // Eastern operational day rather than the browser timezone.
        const day = localAppointmentTime(
          new Date().toISOString(),
          "America/New_York",
        ).slice(0, 10);
        const [metrics, review, failed, appointments] = await Promise.all([
          fetchMetrics(clinic.id, {}, null, controller.signal),
          fetchWorklist(
            clinic.id,
            { executionState: "NEEDS_REVIEW" },
            null,
            null,
            controller.signal,
          ),
          fetchWorklist(
            clinic.id,
            { executionState: "FAILED" },
            null,
            null,
            controller.signal,
          ),
          listAppointments(clinic.id, null, controller.signal, day),
        ]);
        if (controller.signal.aborted) return;
        setDate(day);
        setData({ metrics, review, failed, appointments });
        timer = setTimeout(() => void load(), 15000);
      } catch {
        if (controller.signal.aborted) return;
        setData(null);
        setError(true);
      }
    }
    void load();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [clinic.id]);

  if (error) {
    return <p role="alert">Workspace unavailable. Use Refresh to try again.</p>;
  }
  if (!data) return <output>Loading clinic work…</output>;
  const { metrics, review, failed, appointments } = data;
  const exceptions = [...review.verifications, ...failed.verifications]
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
    .slice(0, 8);

  return (
    <>
      <section
        className="today-metrics"
        aria-label="Clinic verification totals"
      >
        {[
          {
            label: "Needs review",
            count: metrics.execution.needsReview,
            tone: "review",
            detail: "Requires manual follow-up",
          },
          {
            label: "Failed",
            count: metrics.execution.failed,
            tone: "danger",
            detail: "Checks that could not complete",
          },
          {
            label: "In progress",
            count: metrics.execution.queued + metrics.execution.processing,
            tone: "progress",
            detail: "Queued or processing",
          },
        ].map(({ label, count, tone, detail }) => (
          <div className="today-metric" data-tone={tone} key={label}>
            <span>{label}</span>
            <strong>{count.toLocaleString("en-US")}</strong>
            <span>{detail}</span>
          </div>
        ))}
      </section>
      <p className="small">
        Counts include all matching requests in this clinic, not unique patients
        or today's visits.
      </p>
      {selected && (
        <VerificationDetailPanel
          key={selected}
          clinic={clinic}
          id={selected}
          onClose={() => setSelected(null)}
        />
      )}
      <section className="worklist-card" aria-label="Needs attention">
        <div className="worklist-title">
          <h3>Needs attention</h3>
          <button type="button" onClick={() => onNavigate("verifications")}>
            View all requests
          </button>
        </div>
        {exceptions.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Patient</th>
                  <th scope="col">Payer</th>
                  <th scope="col">Service date</th>
                  <th scope="col">Outcome</th>
                </tr>
              </thead>
              <tbody>
                {exceptions.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <button
                        type="button"
                        aria-label={item.patientName + ", " + statusLabel(item)}
                        onClick={() => setSelected(item.id)}
                      >
                        {item.patientName}
                      </button>
                    </td>
                    <td>{item.payerName}</td>
                    <td>{item.serviceDate}</td>
                    <td>
                      <VerificationStatus check={item} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="verification-empty today-empty">
            <span className="empty-symbol" aria-hidden="true">
              ✓
            </span>
            <h3>No outstanding exceptions</h3>
            <p>No failed or needs-review requests.</p>
          </div>
        )}
        <p className="small today-note">
          Showing up to eight requests from the first page of each exception
          queue. Review individual results before contacting patients.
        </p>
      </section>
      <section className="worklist-card" aria-label="Schedule preview">
        <div className="worklist-title">
          <h3>
            Visits on{" "}
            {new Intl.DateTimeFormat("en-US", {
              dateStyle: "long",
              timeZone: "UTC",
            }).format(new Date(date + "T00:00:00Z"))}
          </h3>
          <button type="button" onClick={() => onNavigate("appointments")}>
            View appointments
          </button>
        </div>
        {appointments.appointments.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Patient</th>
                  <th scope="col">Visit time</th>
                  <th scope="col">Time zone</th>
                  <th scope="col">Service</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {appointments.appointments.slice(0, 6).map((item) => (
                  <tr key={item.id}>
                    <td>{item.patientName}</td>
                    <td>{appointmentLabel(item)}</td>
                    <td>{item.timeZone}</td>
                    <td>
                      {
                        {
                          PT: "Physical therapy",
                          OT: "Occupational therapy",
                          ST: "Speech therapy",
                        }[item.serviceType]
                      }
                    </td>
                    <td>
                      {item.status === "scheduled"
                        ? "Scheduled"
                        : item.status === "needs_review"
                          ? "Source needs review"
                          : "Cancelled"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="verification-empty today-empty">
            <h3>No visits on this date</h3>
            <p>Open appointments to plan upcoming visits.</p>
          </div>
        )}
        <p className="small today-note">
          First six visits with this local service date. The date is selected
          using Eastern time; no clinic time zone is configured yet.
        </p>
      </section>
    </>
  );
}

export function TodayWorkspace({
  clinic,
  onNavigate,
}: {
  clinic: Clinic;
  onNavigate: (view: WorkspaceView) => void;
}) {
  const [revision, setRevision] = useState(0);
  return (
    <div className="verification-workspace today-workspace">
      <header className="workspace-heading">
        <div>
          <h2>Today</h2>
          <p className="small">Review outstanding requests and plan visits.</p>
        </div>
        <div className="workspace-actions">
          <button
            type="button"
            onClick={() => setRevision((value) => value + 1)}
          >
            Refresh
          </button>
          <button
            type="button"
            className="directory-primary"
            onClick={() => onNavigate("patients")}
          >
            Patients
          </button>
        </div>
      </header>
      <TodayContent
        key={clinic.id + ":" + revision}
        clinic={clinic}
        onNavigate={onNavigate}
      />
    </div>
  );
}
