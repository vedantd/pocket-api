"use client";

import { useEffect, useRef, useState } from "react";
import { getSyncReadiness, runHealthieSync } from "../lib/healthie-sync";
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
    void getSyncReadiness(clinicId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setReady(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setReady(null);
          setError("Unable to confirm synchronization readiness.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      pending.current?.abort();
    };
  }, [clinicId, generation]);

  async function synchronize() {
    if (
      pending.current ||
      mappingLocked ||
      loading ||
      connectionRefreshing ||
      ready !== "READY"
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
      const value = await runHealthieSync(clinicId, controller.signal);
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
        Imports only the server-approved synthetic patient and appointment
        window. Eligibility uses the mock provider; this is not live insurance
        verification.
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
      <div className="workspace-actions">
        <button
          type="button"
          className="integration-connect"
          disabled={
            busy ||
            mappingLocked ||
            loading ||
            connectionRefreshing ||
            ready !== "READY"
          }
          onClick={() => void synchronize()}
        >
          {busy ? "Synchronizing…" : "Sync appointments"}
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
          <p className="small">
            {summary.kind === "INTERRUPTED"
              ? "Earlier imports may already be committed. Check the worklist before retrying."
              : "Imported appointments have a durable mock coverage request. Replays may reuse an existing request."}
          </p>
        </div>
      )}
      {result && !summary && (
        <p role="alert">
          No completed synchronization was confirmed. Refresh readiness and
          check the sandbox configuration before retrying.
        </p>
      )}
      <HealthieMappingControls
        clinicId={clinicId}
        disabled={busy || loading || connectionRefreshing || ready !== "READY"}
        onLockChange={(locked) => {
          setMappingLocked(locked);
          onBusyChange(locked);
          if (!locked) setGeneration((value) => value + 1);
        }}
      />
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
