"use client";

import { useEffect, useRef, useState } from "react";
import type { Clinic } from "../lib/api";
import { connectHealthie, getHealthieStatus } from "../lib/integrations";
import type { IntegrationStatus } from "../lib/integrations";
import { HealthieSyncControls } from "./healthie-sync-controls";
import "./workspace.css";
import "./integrations.css";

const labels: Record<IntegrationStatus, string> = {
  AVAILABLE: "Ready to connect",
  REGISTERED: "Registered",
  UNAVAILABLE: "Configuration unavailable",
  DISABLED: "Not enabled",
};

const descriptions: Record<IntegrationStatus, string> = {
  AVAILABLE: "The server has a sandbox credential assigned to this clinic.",
  REGISTERED:
    "A Healthie organization is registered to this clinic. This is not a live health check.",
  UNAVAILABLE:
    "The server has no usable sandbox credential assigned to this clinic. Contact the local operator.",
  DISABLED: "The local sandbox integration is not enabled on this server.",
};

export function IntegrationsWorkspace({
  clinic,
  onAppointments,
  onChecks,
}: {
  clinic: Clinic;
  onAppointments: () => void;
  onChecks: () => void;
}) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const pending = useRef<AbortController | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload is an explicit refresh generation.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setMessage("");
    void getHealthieStatus(clinic.id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setStatus(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStatus(null);
          setMessage("Unable to load connection status. Refresh to try again.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      pending.current?.abort();
    };
  }, [clinic.id, reload]);

  async function connect() {
    if (pending.current || loading || status !== "AVAILABLE") return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const result = await connectHealthie(clinic.id, controller.signal);
      if (controller.signal.aborted) return;
      if (result === "REVIEW") {
        setStatus(null);
        setMessage(
          "Connection not confirmed. Refresh status before trying again.",
        );
      } else {
        setStatus(result);
      }
    } catch {
      if (!controller.signal.aborted) {
        setStatus(null);
        setMessage(
          "Connection not confirmed. Refresh status before trying again.",
        );
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="verification-workspace" aria-label="Integrations">
      <header className="workspace-heading">
        <div>
          <h2>Integrations</h2>
          <p className="small">Manage connected systems for {clinic.name}.</p>
        </div>
        <button
          type="button"
          disabled={loading || busy || syncBusy}
          onClick={() => setReload((value) => value + 1)}
        >
          Refresh status
        </button>
      </header>
      <article className="worklist-card integration-card">
        <div className="integration-heading">
          <span className="integration-mark" aria-hidden="true">
            H
          </span>
          <div>
            <h3>Healthie</h3>
            <p className="small">Electronic health record · Sandbox only</p>
          </div>
          <output
            className="check-status"
            data-state={status === "REGISTERED" ? "ACTIVE" : "UNKNOWN"}
          >
            {loading ? "Checking status" : status ? labels[status] : "Unknown"}
          </output>
        </div>
        {!loading && status && <p>{descriptions[status]}</p>}
        {message && <p role="alert">{message}</p>}
        {!loading && status === "AVAILABLE" && (
          <div className="workspace-actions">
            <button
              type="button"
              className="integration-connect"
              disabled={busy}
              onClick={() => void connect()}
            >
              {busy ? "Connecting…" : "Connect Healthie"}
            </button>
          </div>
        )}
        {status === "REGISTERED" ? (
          <HealthieSyncControls
            key={clinic.id}
            clinicId={clinic.id}
            connectionRefreshing={loading}
            onBusyChange={setSyncBusy}
            onAppointments={onAppointments}
            onChecks={onChecks}
          />
        ) : (
          <div className="integration-details">
            <strong>Clinical synchronization</strong>
            <p className="small">
              Register the connection before importing synthetic appointments.
            </p>
          </div>
        )}
      </article>
      <article className="worklist-card integration-card">
        <div className="integration-heading">
          <span className="integration-mark" aria-hidden="true">
            S
          </span>
          <div>
            <h3>Stedi</h3>
            <p className="small">Insurance eligibility · Sandbox adapter</p>
          </div>
          <span className="check-status">Server managed</span>
        </div>
        <p>
          The verification worker selects the provider. This page does not
          validate live coverage or change provider configuration.
        </p>
      </article>
    </section>
  );
}
