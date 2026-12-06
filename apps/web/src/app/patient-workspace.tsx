"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import {
  correctPatient,
  createPatient,
  getPatient,
  listPatients,
} from "../lib/patients";
import type { Patient, PatientInput, PatientPage } from "../lib/patients";
import { FocusedDialog } from "./focused-dialog";
import { PatientChecks } from "./patient-checks";
import { PatientCoverageSummary } from "./patient-coverage-summary";
import { PatientVerificationHistory } from "./patient-verification-history";
import { PolicyWorkspace } from "./policy-workspace";
import "./workspace.css";
import "./patient.css";
import "./directory.css";

function formatDob(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value + "T00:00:00Z"));
}

function PatientForm({
  patient,
  onSave,
  onCancel,
  onReload,
}: {
  patient?: Patient;
  onSave: (input: PatientInput) => Promise<void>;
  onCancel: () => void;
  onReload?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const pending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || blocked) return;
    const data = new FormData(event.currentTarget);
    const input = {
      firstName: String(data.get("firstName") ?? "").trim(),
      lastName: String(data.get("lastName") ?? "").trim(),
      dateOfBirth: String(data.get("dateOfBirth") ?? ""),
    };
    if (!input.firstName || !input.lastName || !input.dateOfBirth) {
      setError("Enter the patient's name and date of birth.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave(input);
    } catch (failure) {
      const conflict = failure instanceof ApiError && failure.status === 409;
      const rejected =
        failure instanceof ApiError &&
        [400, 401, 403, 404, 429].includes(failure.status);
      setBlocked(conflict || !rejected);
      setError(
        conflict
          ? "This record changed elsewhere. Reload the latest record before editing again."
          : rejected
            ? "The patient could not be saved. Check the information and your access."
            : "Save not confirmed. Return to the directory and check whether the change was saved before trying again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <FocusedDialog
      title={patient ? "Edit patient" : "Add patient"}
      description={
        patient
          ? "Update the patient’s synthetic demographic information."
          : "Step 1 of 2 · Patient details. Use synthetic information only."
      }
      busy={busy}
      onClose={onCancel}
    >
      <form className="stack" onSubmit={submit}>
        <fieldset disabled={busy} className="intake-fields">
          <label>
            First name
            <input
              name="firstName"
              defaultValue={patient?.firstName}
              maxLength={100}
              required
            />
          </label>
          <label>
            Last name
            <input
              name="lastName"
              defaultValue={patient?.lastName}
              maxLength={100}
              required
            />
          </label>
          <label>
            Date of birth
            <input
              name="dateOfBirth"
              type="date"
              defaultValue={patient?.dateOfBirth}
              min="1900-01-01"
              max={new Date().toISOString().slice(0, 10)}
              required
            />
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer className="focused-dialog-actions">
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          {blocked && onReload ? (
            <button type="button" onClick={onReload}>
              Reload record
            </button>
          ) : (
            <button type="submit" disabled={busy || blocked}>
              {busy
                ? "Saving…"
                : patient
                  ? "Save changes"
                  : "Save and continue"}
            </button>
          )}
        </footer>
      </form>
    </FocusedDialog>
  );
}

function PatientDetails({
  clinic,
  id,
  initialTab,
  onSaved,
  onFinishOnboarding,
  onClose,
}: {
  clinic: Clinic;
  id: string;
  initialTab: "overview" | "insurance";
  onSaved: () => void;
  onFinishOnboarding: () => void;
  onClose: () => void;
}) {
  const [patient, setPatient] = useState<Patient | null>(null);
  const [policyRevision, setPolicyRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<
    "overview" | "insurance" | "actions" | "history"
  >(initialTab);
  const [notice, setNotice] = useState("");
  const [onboarding, setOnboarding] = useState(initialTab === "insurance");
  const [reload, setReload] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload explicitly requests a fresh record after a conflict.
  useEffect(() => {
    const controller = new AbortController();
    setPatient(null);
    setFailed(false);
    void getPatient(clinic.id, id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPatient(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinic.id, id, reload]);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <section className="patient-profile stack" aria-label="Patient detail">
      <div className="profile-back">
        <button type="button" onClick={onClose}>
          ← Back to patients
        </button>
      </div>
      <h2 tabIndex={-1} ref={heading}>
        {patient
          ? `${patient.firstName} ${patient.lastName}`
          : "Patient record"}
      </h2>
      {failed ? (
        <div role="alert" className="stack">
          <p>Patient could not be loaded.</p>
          <button type="button" onClick={() => setReload((value) => value + 1)}>
            Retry
          </button>
        </div>
      ) : patient ? (
        <>
          <div className="patient-identity">
            <span className="patient-avatar" aria-hidden="true">
              {patient.firstName.slice(0, 1)}
              {patient.lastName.slice(0, 1)}
            </span>
            <div className="profile-name">
              <h3>Patient details</h3>
              <p className="small">
                Date of birth: {formatDob(patient.dateOfBirth)}
              </p>
            </div>
            {clinic.role !== "viewer" && (
              <button type="button" onClick={() => setEditing(true)}>
                Edit patient
              </button>
            )}
          </div>
          {patient.sourceReviewRequired && (
            <p role="alert">
              Patient source needs review. New eligibility checks are blocked.
            </p>
          )}
          {notice && <output className="profile-notice">{notice}</output>}
          {editing && clinic.role !== "viewer" && (
            <PatientForm
              patient={patient}
              onCancel={() => setEditing(false)}
              onReload={() => {
                setEditing(false);
                setNotice("");
                setReload((value) => value + 1);
                onSaved();
              }}
              onSave={async (input) => {
                const updated = await correctPatient(clinic.id, id, {
                  ...input,
                  revision: patient.revision,
                });
                setPatient(updated);
                setEditing(false);
                setNotice("Patient details updated.");
                onSaved();
              }}
            />
          )}
          <nav className="profile-tabs" aria-label="Patient sections">
            {(
              [
                ["overview", "Overview"],
                ["insurance", "Insurance"],
                ["actions", "Visits and checks"],
                ["history", "Verification history"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-current={tab === value ? "page" : undefined}
                onClick={() => {
                  if (value !== "insurance") {
                    setOnboarding(false);
                    onFinishOnboarding();
                  }
                  setTab(value);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab === "overview" && (
            <div className="patient-overview-grid">
              <section className="worklist-card patient-panel">
                <h3>Patient information</h3>
                <dl className="profile-facts overview-facts">
                  <div>
                    <dt>First name</dt>
                    <dd>{patient.firstName}</dd>
                  </div>
                  <div>
                    <dt>Last name</dt>
                    <dd>{patient.lastName}</dd>
                  </div>
                  <div>
                    <dt>Date of birth</dt>
                    <dd>{formatDob(patient.dateOfBirth)}</dd>
                  </div>
                </dl>
              </section>
              <PatientCoverageSummary
                key={patient.id + ":" + policyRevision}
                clinic={clinic}
                patientId={patient.id}
                onInsurance={() => setTab("insurance")}
              />
              <section className="worklist-card patient-panel overview-actions">
                <div>
                  <h3>Clinical activity</h3>
                  <p className="small">
                    Review previous checks or start work for an upcoming visit.
                  </p>
                </div>
                <div className="directory-actions">
                  <button type="button" onClick={() => setTab("history")}>
                    View verification history
                  </button>
                  {clinic.role !== "viewer" && (
                    <button
                      type="button"
                      className="directory-primary"
                      onClick={() => setTab("actions")}
                    >
                      Verify or schedule
                    </button>
                  )}
                </div>
              </section>
            </div>
          )}
          {tab === "insurance" && (
            <PolicyWorkspace
              clinic={clinic}
              patientId={patient.id}
              onboarding={onboarding}
              onFinishOnboarding={() => {
                setOnboarding(false);
                onFinishOnboarding();
              }}
              onChanged={() => {
                setPolicyRevision((value) => value + 1);
                onSaved();
              }}
              onVerify={() => {
                setOnboarding(false);
                setTab("actions");
              }}
            />
          )}
          {tab === "history" && (
            <PatientVerificationHistory
              clinic={clinic}
              patientId={patient.id}
            />
          )}
          {tab === "actions" && (
            <PatientChecks
              clinic={clinic}
              patient={patient}
              revision={policyRevision}
              onInsurance={() => setTab("insurance")}
            />
          )}
        </>
      ) : (
        <output>Loading patient…</output>
      )}
    </section>
  );
}

function PatientList({
  clinic,
  query,
  cursor,
  previous,
  next,
  select,
  selected,
}: {
  clinic: Clinic;
  query: string;
  cursor: string | null;
  previous: (() => void) | undefined;
  next: (cursor: string) => void;
  select: (id: string) => void;
  selected: string | null;
}) {
  const [page, setPage] = useState<PatientPage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void listPatients(clinic.id, query, cursor, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinic.id, query, cursor]);

  if (failed) {
    return <p role="alert">Directory unavailable. Use Refresh to retry.</p>;
  }
  if (!page) return <output>Loading patients…</output>;
  return (
    <section className="worklist-card" aria-label="Patient directory">
      <div className="worklist-title">
        <h3>Patient directory</h3>
        <span>{page.patients.length} on this page</span>
      </div>
      {page.patients.length === 0 ? (
        <div className="verification-empty">
          <h3>No matching patients</h3>
          <p>Try another name or add a patient if permitted.</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col">Date of birth</th>
              </tr>
            </thead>
            <tbody>
              {page.patients.map((patient) => (
                <tr key={patient.id} data-selected={selected === patient.id}>
                  <td>
                    <button
                      className="patient-name"
                      type="button"
                      aria-label={
                        "Open " + patient.firstName + " " + patient.lastName
                      }
                      onClick={() => select(patient.id)}
                    >
                      <span className="patient-avatar" aria-hidden="true">
                        {patient.firstName.slice(0, 1)}
                        {patient.lastName.slice(0, 1)}
                      </span>
                      <span>
                        {patient.firstName} {patient.lastName}
                      </span>
                    </button>
                  </td>
                  <td>{formatDob(patient.dateOfBirth)}</td>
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
        <span>{page.patients.length} on this page</span>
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

export function PatientWorkspace({
  clinic,
  selected,
  onSelect,
}: {
  clinic: Clinic;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [onboardingId, setOnboardingId] = useState<string | null>(null);
  const cursor = cursors.at(-1) ?? null;

  function refresh() {
    setRevision((value) => value + 1);
  }

  if (selected) {
    return (
      <div className="verification-workspace">
        <PatientDetails
          key={clinic.id + ":" + selected}
          clinic={clinic}
          id={selected}
          initialTab={selected === onboardingId ? "insurance" : "overview"}
          onSaved={refresh}
          onFinishOnboarding={() => setOnboardingId(null)}
          onClose={() => {
            onSelect(null);
            setOnboardingId(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="verification-workspace">
      <header className="workspace-heading">
        <div>
          <p className="eyebrow">CLINICAL DIRECTORY</p>
          <h2>Patients</h2>
          <p className="small">Find patients and manage their insurance.</p>
        </div>
        <div className="directory-actions">
          <button type="button" onClick={refresh}>
            Refresh
          </button>
          {clinic.role !== "viewer" && (
            <button
              className="directory-primary"
              type="button"
              onClick={() => setAdding(true)}
            >
              Add patient
            </button>
          )}
        </div>
      </header>
      <form
        className="directory-search"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          setQuery(String(data.get("query") ?? "").trim());
          setCursors([null]);
          refresh();
        }}
      >
        <label>
          Patient name
          <input
            name="query"
            defaultValue={query}
            placeholder="Search by patient name"
            minLength={2}
            maxLength={100}
          />
        </label>
        <button type="submit">Search</button>
      </form>
      {adding && clinic.role !== "viewer" && (
        <PatientForm
          onCancel={() => setAdding(false)}
          onSave={async (input) => {
            const patient = await createPatient(clinic.id, input);
            setAdding(false);
            setOnboardingId(patient.id);
            onSelect(patient.id);
            setCursors([null]);
            refresh();
          }}
        />
      )}
      <PatientList
        key={clinic.id + ":" + revision + ":" + (cursor ?? "first")}
        clinic={clinic}
        query={query}
        cursor={cursor}
        previous={
          cursors.length > 1
            ? () => setCursors((items) => items.slice(0, -1))
            : undefined
        }
        next={(value) => setCursors((items) => [...items, value])}
        selected={selected}
        select={(id) => {
          setAdding(false);
          setOnboardingId(null);
          onSelect(id);
        }}
      />
    </div>
  );
}
