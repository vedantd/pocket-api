"use client";

import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import { fetchAudit } from "../lib/audit";
import type { AuditPage } from "../lib/audit";
import "./workspace.css";
import "./operations.css";

function AuditResults({
  clinicId,
  cursor,
  previous,
  next,
}: {
  clinicId: string;
  cursor: string | null;
  previous: (() => void) | undefined;
  next: (cursor: string) => void;
}) {
  const [page, setPage] = useState<AuditPage | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetchAudit(clinicId, cursor, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPage(result);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          failure instanceof ApiError && failure.status === 403
            ? "Audit access is restricted. Refresh your clinic access."
            : "Audit history unavailable. Refresh to retry.",
        );
      });
    return () => controller.abort();
  }, [clinicId, cursor]);

  if (error) return <p role="alert">{error}</p>;
  if (!page) {
    return (
      <div className="worklist-card workspace-loading" aria-busy="true">
        <output>Loading audit history…</output>
        <div className="loading-placeholder" aria-hidden="true" />
        <div className="loading-placeholder" aria-hidden="true" />
      </div>
    );
  }
  return (
    <section
      className="worklist-card admin-worklist"
      aria-label="Audit history"
    >
      <div className="worklist-title">
        <h3>Activity log</h3>
        <span>{page.events.length} on this page</span>
      </div>
      {page.events.length === 0 ? (
        <div className="verification-empty">
          <h3>No audit events on this page.</h3>
          <p>Recorded clinic activity will appear here.</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Occurred (UTC)</th>
                <th scope="col">Action</th>
                <th scope="col">Actor</th>
                <th scope="col">Resource ID</th>
              </tr>
            </thead>
            <tbody>
              {page.events.map((event) => (
                <tr key={event.id}>
                  <td>
                    <time dateTime={event.occurredAt} className="audit-time">
                      <strong>{event.occurredAt.slice(0, 10)}</strong>
                      <small>{event.occurredAt.slice(11, 23)} UTC</small>
                    </time>
                  </td>
                  <td className="audit-action">
                    {event.action.replaceAll("_", " ")}
                  </td>
                  <td>
                    <span
                      className="operations-pill"
                      data-state={event.actorKind}
                    >
                      {event.actorKind === "USER" ? "User" : "System"}
                    </span>
                    {event.actorId && (
                      <small className="audit-id">{event.actorId}</small>
                    )}
                  </td>
                  <td className="audit-id">{event.resourceId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="workspace-pagination">
        <button type="button" disabled={!previous} onClick={previous}>
          Previous
        </button>
        <span>{page.events.length} on this page</span>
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
  );
}

export function AuditWorkspace({ clinic }: { clinic: Clinic }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const cursor = cursors.at(-1) ?? null;

  if (clinic.role !== "owner" && clinic.role !== "administrator") {
    return <p role="alert">Audit history requires administrator access.</p>;
  }
  return (
    <div className="verification-workspace">
      <header className="workspace-heading">
        <div>
          <p className="eyebrow">GOVERNANCE</p>
          <h2>Audit history</h2>
          <p className="small">Recorded user and system actions.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCursors([null]);
            setRevision((value) => value + 1);
          }}
        >
          Refresh
        </button>
      </header>
      <section className="worklist-card admin-context" aria-label="Log scope">
        <div>
          <h3>Clinic activity</h3>
          <p className="small">
            User and system events for this clinic. Times are shown in UTC.
          </p>
        </div>
        <span className="operations-pill">Read only</span>
      </section>
      <AuditResults
        key={clinic.id + ":" + revision + ":" + cursor}
        clinicId={clinic.id}
        cursor={cursor}
        previous={
          cursors.length > 1
            ? () => setCursors((items) => items.slice(0, -1))
            : undefined
        }
        next={(value) => setCursors((items) => [...items, value])}
      />
    </div>
  );
}
