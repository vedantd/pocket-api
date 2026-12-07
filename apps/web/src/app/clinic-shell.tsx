"use client";

import { useState } from "react";
import type { Actor, Clinic } from "../lib/api";
import type { WorkspaceView } from "../lib/workspace-route";
import { AppointmentWorkspace } from "./appointment-workspace";
import { AuditWorkspace } from "./audit-workspace";
import { Brand } from "./brand";
import { NavigationIcon } from "./navigation-icon";
import { IntakeWorkspace } from "./intake-workspace";
import { IntegrationsWorkspace } from "./integrations-workspace";
import { PatientWorkspace } from "./patient-workspace";
import { SelectField } from "./select-field";
import { TodayWorkspace } from "./today-workspace";
import { TeamWorkspace } from "./team-workspace";
import { VerificationWorkspace } from "./verification-workspace";
import "./shell.css";

interface Props {
  actor: Actor;
  clinic: Clinic;
  clinics: Clinic[];
  reviewerMode?: boolean;
  busy: boolean;
  view: WorkspaceView;
  recordId: string | null;
  onNavigate: (view: WorkspaceView, recordId?: string) => void;
  onSwitch: (id: string) => void;
  onManage: () => void;
  onSecurity: () => void;
  onRefresh: () => void;
  onLogout: () => void;
}

const titles: Record<WorkspaceView, string> = {
  today: "Today",
  intake: "Patient intake",
  verifications: "All checks",
  eligibility: "Eligibility checks",
  benefits: "Benefit checks",
  patients: "Patients",
  appointments: "Appointments",
  team: "Team",
  audit: "Audit history",
  integrations: "Integrations",
};

export function ClinicShell({
  actor,
  clinic,
  clinics,
  reviewerMode = false,
  busy,
  view,
  recordId,
  onNavigate,
  onSwitch,
  onManage,
  onSecurity,
  onRefresh,
  onLogout,
}: Props) {
  const [requestsOpen, setRequestsOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const canAudit = clinic.role === "owner" || clinic.role === "administrator";
  const canIntegrate = clinic.role === "owner";
  const activeView =
    ((view === "audit" || view === "team") && !canAudit) ||
    (view === "integrations" && !canIntegrate) ||
    (view === "intake" && clinic.role === "viewer")
      ? "verifications"
      : view;
  const requestView = ["verifications", "eligibility", "benefits"].includes(
    activeView,
  );
  const settingsView =
    activeView === "audit" ||
    activeView === "team" ||
    activeView === "integrations";
  const requestsVisible = requestsOpen || requestView;
  const settingsVisible = settingsOpen || settingsView;

  function navigate(next: WorkspaceView) {
    if (next === activeView && !recordId) return;
    onNavigate(next);
  }

  return (
    <main className="clinic-shell" data-collapsed={collapsed}>
      <aside className="clinic-sidebar" aria-label="Clinic navigation">
        <div className="shell-brand">
          <Brand />
          <button
            type="button"
            className="sidebar-toggle"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((value) => !value)}
          >
            <NavigationIcon name="sidebar" />
          </button>
        </div>
        <div className="clinic-picker">
          <span>Clinic</span>
          {reviewerMode && clinics.length === 1 ? (
            <strong className="practice-name">{clinic.name}</strong>
          ) : (
            <SelectField
              label="Clinic"
              value={clinic.id}
              disabled={busy}
              onValueChange={onSwitch}
              options={clinics.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
            />
          )}
        </div>
        <span className="clinic-role">{clinic.role}</span>
        <nav aria-label="Workspace">
          <p className="nav-caption">Workspace</p>
          <button
            type="button"
            aria-label="Today"
            title="Today"
            aria-current={activeView === "today" ? "page" : undefined}
            onClick={() => navigate("today")}
          >
            <NavigationIcon name="today" />
            <span className="nav-label">Today</span>
          </button>
          {clinic.role !== "viewer" && (
            <button
              type="button"
              aria-label="Patient intake"
              title="Patient intake"
              aria-current={activeView === "intake" ? "page" : undefined}
              onClick={() => navigate("intake")}
            >
              <NavigationIcon name="intake" />
              <span className="nav-label">Patient intake</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Requests"
            title="Requests"
            aria-expanded={requestsVisible}
            data-active={requestView}
            onClick={() => {
              if (collapsed) setCollapsed(false);
              else if (!requestView) setRequestsOpen((value) => !value);
              else navigate("verifications");
            }}
          >
            <NavigationIcon name="checks" />
            <span className="nav-label">Requests</span>
          </button>
          {requestsVisible && (
            <div className="nav-children request-children">
              {(["verifications", "eligibility", "benefits"] as const).map(
                (item) => (
                  <button
                    key={item}
                    type="button"
                    aria-current={activeView === item ? "page" : undefined}
                    onClick={() => navigate(item)}
                  >
                    {titles[item]}
                  </button>
                ),
              )}
            </div>
          )}
          <button
            type="button"
            aria-label="Patients"
            title="Patients"
            aria-current={activeView === "patients" ? "page" : undefined}
            onClick={() => navigate("patients")}
          >
            <NavigationIcon name="patients" />
            <span className="nav-label">Patients</span>
          </button>
          <button
            type="button"
            aria-label="Appointments"
            title="Appointments"
            aria-current={activeView === "appointments" ? "page" : undefined}
            onClick={() => navigate("appointments")}
          >
            <NavigationIcon name="appointments" />
            <span className="nav-label">Appointments</span>
          </button>
          <p className="nav-caption">Administration</p>
          <button
            type="button"
            aria-label="Settings"
            title="Settings"
            aria-expanded={settingsVisible}
            data-active={settingsView}
            onClick={() => {
              if (collapsed) {
                setCollapsed(false);
                setSettingsOpen(true);
              } else if (!settingsView) {
                setSettingsOpen((value) => !value);
              }
            }}
          >
            <NavigationIcon name="settings" />
            <span className="nav-label">Settings</span>
          </button>
          {settingsVisible && (
            <div className="nav-children settings-children">
              {canAudit && (
                <>
                  <button
                    type="button"
                    aria-current={activeView === "team" ? "page" : undefined}
                    onClick={() => navigate("team")}
                  >
                    Team
                  </button>
                  <button
                    type="button"
                    aria-current={activeView === "audit" ? "page" : undefined}
                    onClick={() => navigate("audit")}
                  >
                    Audit history
                  </button>
                </>
              )}
              {canIntegrate && (
                <button
                  type="button"
                  aria-current={
                    activeView === "integrations" ? "page" : undefined
                  }
                  onClick={() => navigate("integrations")}
                >
                  Integrations
                </button>
              )}
              {(!reviewerMode || clinics.length > 1) && (
                <button type="button" onClick={onManage} disabled={busy}>
                  Manage clinics
                </button>
              )}
              <button type="button" onClick={onSecurity} disabled={busy}>
                Account security
              </button>
              <button type="button" onClick={onRefresh} disabled={busy}>
                Refresh access
              </button>
            </div>
          )}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-account" title={actor.email}>
            <span className="account-avatar" aria-hidden="true">
              {actor.email.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <p className="small">Signed in as</p>
              <p className="account-email">{actor.email}</p>
            </div>
          </div>
          <p className="demo-indicator">Synthetic demo only</p>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={onLogout}
            disabled={busy}
          >
            <NavigationIcon name="logout" />
            <span className="nav-label">Sign out</span>
          </button>
        </div>
      </aside>
      <section className="clinic-content" aria-label="Clinic workspace">
        <header className="workspace-breadcrumb">
          <span>
            {requestView ? "Requests" : settingsView ? "Settings" : "Workspace"}
          </span>
          <span aria-hidden="true">/</span>
          <strong>{titles[activeView]}</strong>
        </header>
        <div className="workspace-body">
          {activeView === "today" && (
            <TodayWorkspace
              key={clinic.id}
              clinic={clinic}
              onNavigate={navigate}
            />
          )}
          {activeView === "intake" && (
            <IntakeWorkspace
              key={clinic.id}
              clinic={clinic}
              selected={recordId}
              onSelect={(id) => onNavigate("intake", id ?? undefined)}
            />
          )}
          {requestView && (
            <VerificationWorkspace
              key={clinic.id + ":" + activeView}
              clinic={clinic}
              selected={recordId}
              onSelect={(id) => onNavigate(activeView, id ?? undefined)}
              initialKind={
                activeView === "eligibility"
                  ? "COVERAGE"
                  : activeView === "benefits"
                    ? "BENEFITS"
                    : undefined
              }
            />
          )}
          {activeView === "patients" && (
            <PatientWorkspace
              key={clinic.id}
              clinic={clinic}
              selected={recordId}
              onSelect={(id) => onNavigate("patients", id ?? undefined)}
            />
          )}
          {activeView === "appointments" && (
            <AppointmentWorkspace
              key={clinic.id}
              clinic={clinic}
              selected={recordId}
              onSelect={(id) => onNavigate("appointments", id ?? undefined)}
            />
          )}
          {activeView === "team" && (
            <TeamWorkspace
              key={clinic.id}
              clinic={clinic}
              actorId={actor.userId}
            />
          )}
          {activeView === "integrations" && (
            <IntegrationsWorkspace
              key={clinic.id}
              clinic={clinic}
              onAppointments={() => navigate("appointments")}
              onChecks={() => navigate("eligibility")}
            />
          )}
          {activeView === "audit" && (
            <AuditWorkspace key={clinic.id} clinic={clinic} />
          )}
        </div>
      </section>
    </main>
  );
}
