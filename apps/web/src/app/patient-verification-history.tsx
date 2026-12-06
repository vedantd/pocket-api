"use client";

import { useEffect, useState } from "react";
import type { Clinic } from "../lib/api";
import { fetchWorklist } from "../lib/verifications";
import type { WorklistPage } from "../lib/verifications";
import { VerificationDetailPanel } from "./verification-detail";
import { VerificationStatus } from "./verification-status";

export function PatientVerificationHistory({
  clinic,
  patientId,
}: {
  clinic: Clinic;
  patientId: string;
}) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const cursor = cursors.at(-1) ?? null;

  return (
    <section className="stack" aria-label="Patient verification history">
      {selected && (
        <VerificationDetailPanel
          key={selected}
          clinic={clinic}
          id={selected}
          onClose={() => setSelected(null)}
        />
      )}
      <HistoryPage
        key={clinic.id + ":" + patientId + ":" + revision + ":" + cursor}
        clinicId={clinic.id}
        patientId={patientId}
        cursor={cursor}
        onSelect={setSelected}
        onRefresh={() => {
          setSelected(null);
          setCursors([null]);
          setRevision((value) => value + 1);
        }}
        previous={
          cursors.length > 1
            ? () => {
                setSelected(null);
                setCursors((items) => items.slice(0, -1));
              }
            : undefined
        }
        next={(value) => {
          setSelected(null);
          setCursors((items) => [...items, value]);
        }}
      />
    </section>
  );
}

function HistoryPage({
  clinicId,
  patientId,
  cursor,
  onSelect,
  onRefresh,
  previous,
  next,
}: {
  clinicId: string;
  patientId: string;
  cursor: string | null;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  previous: (() => void) | undefined;
  next: (cursor: string) => void;
}) {
  const [page, setPage] = useState<WorklistPage | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetchWorklist(
      clinicId,
      { patientId },
      null,
      cursor,
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.verifications.some((item) => item.patientId !== patientId)) {
          setFailed(true);
          return;
        }
        setPage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinicId, patientId, cursor]);

  return (
    <section className="worklist-card patient-history">
      <header className="worklist-title">
        <div>
          <h3>Verification history</h3>
          <p className="small">Coverage and benefits checks for this patient.</p>
        </div>
        <button type="button" onClick={onRefresh}>
          Refresh history
        </button>
      </header>
      {failed ? (
        <p role="alert" className="workspace-message">
          Verification history unavailable. Refresh to try again.
        </p>
      ) : !page ? (
        <output className="workspace-message">Loading history…</output>
      ) : page.verifications.length === 0 ? (
        <div className="verification-empty">
          <h3>No verifications for this patient.</h3>
          <p>Submitted coverage and benefits checks will appear here.</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">Service date</th>
                <th scope="col">Payer</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {page.verifications.map((item) => (
                <tr key={item.id}>
                  <td>
                    <button type="button" onClick={() => onSelect(item.id)}>
                      {item.kind === "BENEFITS" ? "Benefits" : "Coverage"}
                    </button>
                  </td>
                  <td>{item.serviceDate}</td>
                  <td>{item.payerName}</td>
                  <td>
                    <VerificationStatus check={item} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page && (previous || page.nextCursor) && (
        <div className="workspace-pagination">
          <button type="button" disabled={!previous} onClick={previous}>
            Previous
          </button>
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
      )}
    </section>
  );
}
