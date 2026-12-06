"use client";

import { useEffect, useRef, useState } from "react";
import {
  getSyncConfiguration,
  runHealthieSync,
  syncReviewLabel,
} from "../lib/healthie-sync";
import type { SyncReadiness, SyncResult } from "../lib/healthie-sync";
import { HealthieMappingControls } from "./healthie-mapping-controls";

export function HealthieSyncControls({
  clinicId,
  connectionRefreshing,
  onBusyChange,
  onAppointments,
  onChecks,
}: {
  clinicId: string;
  connectionRefreshing: boolean;
  onBusyChange: (busy: boolean) => void;
  onAppointments: () => void;
  onChecks: () => void;
}) {
  const [ready, setReady] = useState<SyncReadiness | null>(null);
  const [stediEnabled, setStediEnabled] = useState(false);
  const [demoCohort, setDemoCohort] = useState(false);
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mappingLocked, setMappingLocked] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: generation explicitly refreshes readiness.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void getSyncConfiguration(clinicId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setReady(value.kind);
          setStediEnabled(value.stediSandboxEnabled);
          setDemoCohort(!!value.demoCohort);
          if (value.demoCohort) {
            setWindowStart(
              (prior) => prior || value.demoCohort?.start.slice(0, 10) || "",
            );
            setWindowEnd(
              (prior) => prior || value.demoCohort?.end.slice(0, 10) || "",
            );
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setReady(null);
          setStediEnabled(false);
          setDemoCohort(false);
          setError("Unable to confirm synchronization readiness.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [clinicId, generation]);

  // A readiness refresh must never cancel an unrelated write request.
  // biome-ignore lint/correctness/useExhaustiveDependencies: abort on clinic change as well as unmount.
  useEffect(() => {
    return () => pending.current?.abort();
  }, [clinicId]);

  const validWindow =
    !!windowStart &&
    !!windowEnd &&
    Date.parse(windowEnd) > Date.parse(windowStart) &&
    Date.parse(windowEnd) - Date.parse(windowStart) <= 31 * 86400000;

  async function synchronize() {
    if (
      pending.current ||
      mappingLocked ||
      loading ||
      connectionRefreshing ||
      ready !== "READY" ||
      (demoCohort && !validWindow)
    ) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    onBusyChange(true);
    setError("");
    setResult(null);
    try {
      const value = await runHealthieSync(
        clinicId,
        controller.signal,
        fetch,
        demoCohort
          ? {
              start: windowStart + "T00:00:00Z",
              end: windowEnd + "T00:00:00Z",
            }
          : undefined,
      );
      if (controller.signal.aborted) return;
      setResult(value);
      // Require explicit refresh before any subsequent dispatch.
      setReady(null);
    } catch {
      if (!controller.signal.aborted) {
        setReady(null);
        setError(
          "Synchronization not confirmed. Review appointments and checks before refreshing readiness.",
        );
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onBusyChange(false);
      }
    }
  }

  const summary =
    result?.kind === "COMPLETE" || result?.kind === "INTERRUPTED"
      ? result
      : null;

  return (
    <div className="integration-details">
      <strong>Clinical synchronization</strong>
      <p className="small">
        {demoCohort
          ? "Import appointments and insurance from the connected demo patient group. Eligible appointments automatically enter the simulated coverage worklist."
          : "Imports only the server-approved synthetic patient and appointment window. Coverage uses the configured synthetic provider; this is not production insurance verification."}
      </p>
      <output className="small">
        {loading
          ? "Checking readiness…"
          : ready === "READY"
            ? "Ready for a bounded sandbox sync"
            : ready === "DISABLED"
              ? "Synchronization is not enabled"
              : ready === "UNAVAILABLE"
                ? "Approved fixture or configuration unavailable"
                : "Refresh readiness before synchronizing"}
      </output>
      {ready === "READY" && !loading && (
        <p className="small">
          {demoCohort
            ? "Demo cohort · simulated coverage (MOCK). No requests are sent to Stedi."
            : stediEnabled
              ? "Mock and Stedi sandbox mappings are enabled by configuration."
              : "Mock coverage only. Stedi sandbox queueing is not enabled."}
        </p>
      )}
      {demoCohort && (
        <div className="integration-mapping-fields">
          <label>
            Start date (UTC)
            <input
              type="date"
              value={windowStart}
              onChange={(event) => setWindowStart(event.target.value)}
              disabled={busy || loading}
            />
          </label>
          <label>
            End date (exclusive, UTC)
            <input
              type="date"
              value={windowEnd}
              onChange={(event) => setWindowEnd(event.target.value)}
              disabled={busy || loading}
            />
          </label>
          <p className="small">Choose a window of up to 31 days.</p>
        </div>
      )}
      <div className="workspace-actions">
        <button
          type="button"
          className="integration-connect"
          disabled={
            busy ||
            mappingLocked ||
            loading ||
            connectionRefreshing ||
            ready !== "READY" ||
            (demoCohort && !validWindow)
          }
          onClick={() => void synchronize()}
        >
          {busy
            ? "Synchronizing…"
            : demoCohort
              ? "Sync & verify appointments"
              : "Sync appointments"}
        </button>
        <button
          type="button"
          disabled={busy || mappingLocked || loading || connectionRefreshing}
          onClick={() => setGeneration((value) => value + 1)}
        >
          Refresh readiness
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {summary && (
        <div className="result-summary">
          <strong>
            {summary.kind === "INTERRUPTED"
              ? "Synchronization interrupted"
              : "Synchronization completed"}
          </strong>
          <dl className="result-facts">
            <div>
              <dt>Appointments read</dt>
              <dd>{summary.total}</dd>
            </div>
            <div>
              <dt>Confirmed imports</dt>
              <dd>{summary.imported}</dd>
            </div>
            <div>
              <dt>New appointments</dt>
              <dd>{summary.created}</dd>
            </div>
            <div>
              <dt>Needs review</dt>
              <dd>{summary.review}</dd>
            </div>
            {summary.kind === "INTERRUPTED" && (
              <div>
                <dt>Unconfirmed</dt>
                <dd>{summary.total - summary.imported - summary.review}</dd>
              </div>
            )}
          </dl>
          {summary.reviewReasons && summary.reviewReasons.length > 0 && (
            <ul className="small" aria-label="Import review reasons">
              {summary.reviewReasons.map(({ reason, count }) => (
                <li key={reason}>
                  {syncReviewLabel(reason)} ({count})
                </li>
              ))}
            </ul>
          )}
          <p className="small">
            {summary.kind === "INTERRUPTED"
              ? "Earlier imports may already be committed. Check the worklist before retrying."
              : "Imported appointments have a durable sandbox coverage request. Replays may reuse an existing request."}
          </p>
        </div>
      )}
      {result && !summary && (
        <p role="alert">
          {result.kind === "REVIEW" && syncReviewLabel(result.reason)
            ? syncReviewLabel(result.reason)
            : "No completed synchronization was confirmed. Refresh readiness and check the sandbox configuration before retrying."}
        </p>
      )}
      {!demoCohort && (
        <HealthieMappingControls
          clinicId={clinicId}
          stediEnabled={stediEnabled && ready === "READY"}
          disabled={
            busy || loading || connectionRefreshing || ready !== "READY"
          }
          onLockChange={(locked) => {
            setMappingLocked(locked);
            onBusyChange(locked);
            // Mapping confirmation does not alter server readiness configuration.
            // Keep the current readiness; explicit refresh remains available.
          }}
        />
      )}
      <div className="workspace-actions">
        <button
          type="button"
          disabled={busy || mappingLocked}
          onClick={onAppointments}
        >
          View appointments
        </button>
        <button
          type="button"
          disabled={busy || mappingLocked}
          onClick={onChecks}
        >
          View eligibility checks
        </button>
      </div>
    </div>
  );
}
