"use client";

import { useState } from "react";
import { AppointmentWorkspace } from "./appointment-workspace";
import { AuditWorkspace } from "./audit-workspace";
import { Brand } from "./brand";
import { NavigationIcon } from "./navigation-icon";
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
  onSecurity: () => void;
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
  onSecurity,
  onRefresh,
  onLogout,
}: Props) {
  const [view, setView] = useState<
    "verifications" | "patients" | "appointments" | "audit" | "team"
  >("verifications");
  const canAudit = clinic.role === "owner" || clinic.role === "administrator";
  const activeView =
    (view === "audit" || view === "team") && !canAudit ? "verifications" : view;
  return (
    <main className="clinic-shell">
      <aside className="clinic-sidebar" aria-label="Clinic navigation">
        <Brand />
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
          <p className="nav-caption">Workspace</p>
          <button
            type="button"
            aria-current={activeView === "verifications" ? "page" : undefined}
            onClick={() => setView("verifications")}
          >
            <NavigationIcon name="checks" />
            Verifications
          </button>
          <button
            type="button"
            aria-current={activeView === "patients" ? "page" : undefined}
            onClick={() => setView("patients")}
          >
            <NavigationIcon name="patients" />
            Patients
          </button>
          <button
            type="button"
            aria-current={activeView === "appointments" ? "page" : undefined}
            onClick={() => setView("appointments")}
          >
            <NavigationIcon name="appointments" />
            Appointments
          </button>
          {canAudit && (
            <button
              type="button"
              aria-current={activeView === "audit" ? "page" : undefined}
              onClick={() => setView("audit")}
            >
              <NavigationIcon name="audit" />
              Audit history
            </button>
          )}
          {canAudit && (
            <button
              type="button"
              aria-current={activeView === "team" ? "page" : undefined}
              onClick={() => setView("team")}
            >
              <NavigationIcon name="team" />
              Team
            </button>
          )}
          <button type="button" onClick={onManage} disabled={busy}>
            <NavigationIcon name="clinics" />
            Manage clinics
          </button>
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-account">
            <span className="account-avatar" aria-hidden="true">
              {actor.email.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <p className="small">Signed in as</p>
              <p className="account-email">{actor.email}</p>
            </div>
          </div>
          <p className="demo-indicator">Synthetic demo only</p>
          <button type="button" onClick={onSecurity} disabled={busy}>
            Account security
          </button>
          <button type="button" onClick={onRefresh} disabled={busy}>
            <NavigationIcon name="refresh" />
            Refresh access
          </button>
          <button type="button" onClick={onLogout} disabled={busy}>
            <NavigationIcon name="logout" />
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
