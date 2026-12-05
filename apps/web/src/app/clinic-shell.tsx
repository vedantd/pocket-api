"use client";

import { useState } from "react";
import { PatientWorkspace } from "./patient-workspace";
import type { Actor, Clinic } from "../lib/api";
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
  const [view, setView] = useState<"verifications" | "patients">(
    "verifications",
  );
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
            aria-current={view === "verifications" ? "page" : undefined}
            onClick={() => setView("verifications")}
          >
            Verifications
          </button>
          <button
            type="button"
            aria-current={view === "patients" ? "page" : undefined}
            onClick={() => setView("patients")}
          >
            Patients
          </button>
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
        {view === "verifications" ? (
          <VerificationWorkspace key={clinic.id} clinic={clinic} />
        ) : (
          <PatientWorkspace key={clinic.id} clinic={clinic} />
        )}
      </section>
    </main>
  );
}
