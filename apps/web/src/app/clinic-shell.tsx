"use client";

import { useState } from "react";
import { AppointmentWorkspace } from "./appointment-workspace";
import { AuditWorkspace } from "./audit-workspace";
import { PatientWorkspace } from "./patient-workspace";
import type { Actor, Clinic } from "../lib/api";
import { TeamWorkspace } from "./team-workspace";
import { VerificationWorkspace } from "./verification-workspace";

interface Props {
  actor: Actor;
  clinic: Clinic;
  clinics: Clinic[];
  busy: boolean;
  onSwitch: (id: string) => void;
  onManage: () => void;
  onRefresh: () => void;
  onLogout: () => void;
}

export function ClinicShell({
  actor,
  clinic,
  clinics,
  busy,
  onSwitch,
  onManage,
  onRefresh,
  onLogout,
}: Props) {
  const [view, setView] = useState<
    "verifications" | "patients" | "appointments" | "audit" | "team"
  >("verifications");
  const canAudit = clinic.role === "owner" || clinic.role === "administrator";
  const activeView =
    (view === "audit" || view === "team") && !canAudit
      ? "verifications"
      : view;
  return (
    <main className="clinic-shell">
      <aside className="clinic-sidebar" aria-label="Clinic navigation">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            C
          </span>
          ClearCheck
        </div>
        <label className="clinic-picker">
          Clinic
          <select
            value={clinic.id}
            disabled={busy}
            onChange={(event) => onSwitch(event.target.value)}
          >
            {clinics.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <span className="clinic-role">{clinic.role}</span>
        <nav aria-label="Workspace">
          <button
            type="button"
            aria-current={activeView === "verifications" ? "page" : undefined}
            onClick={() => setView("verifications")}
          >
            Verifications
          </button>
          <button
            type="button"
            aria-current={activeView === "patients" ? "page" : undefined}
            onClick={() => setView("patients")}
          >
            Patients
          </button>
          <button
            type="button"
            aria-current={activeView === "appointments" ? "page" : undefined}
            onClick={() => setView("appointments")}
          >
            Appointments
          </button>
          {canAudit && (
            <button
              type="button"
              aria-current={activeView === "audit" ? "page" : undefined}
              onClick={() => setView("audit")}
            >
              Audit history
            </button>
          )}
          {canAudit && (
            <button
              type="button"
              aria-current={activeView === "team" ? "page" : undefined}
              onClick={() => setView("team")}
            >
              Team
            </button>
          )}
          <button type="button" onClick={onManage} disabled={busy}>
            Manage clinics
          </button>
        </nav>
        <div className="sidebar-footer">
          <p className="small">Synthetic demo only</p>
          <p className="small">{actor.email}</p>
          <button type="button" onClick={onRefresh} disabled={busy}>
            Refresh access
          </button>
          <button type="button" onClick={onLogout} disabled={busy}>
            Sign out
          </button>
        </div>
      </aside>
      <section className="clinic-content" aria-label="Clinic workspace">
        {activeView === "verifications" && (
          <VerificationWorkspace key={clinic.id} clinic={clinic} />
        )}
        {activeView === "patients" && (
          <PatientWorkspace key={clinic.id} clinic={clinic} />
        )}
        {activeView === "appointments" && (
          <AppointmentWorkspace key={clinic.id} clinic={clinic} />
        )}
        {activeView === "team" && (
          <TeamWorkspace
            key={clinic.id}
            clinic={clinic}
            actorId={actor.userId}
          />
        )}
        {activeView === "audit" && (
          <AuditWorkspace key={clinic.id} clinic={clinic} />
        )}
      </section>
    </main>
  );
}
