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
import { PatientChecks } from "./patient-checks";
import { PolicyWorkspace } from "./policy-workspace";
import "./workspace.css";
import "./patient.css";
import "./directory.css";

function PatientForm({
  patient,
  onSave,
}: {
  patient?: Patient;
  onSave: (input: PatientInput) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      await onSave({
        firstName: String(data.get("firstName") ?? "").trim(),
        lastName: String(data.get("lastName") ?? "").trim(),
        dateOfBirth: String(data.get("dateOfBirth") ?? ""),
      });
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 409
          ? "This patient changed. Close the form and reopen the record."
          : "Save not confirmed. Check the directory before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <h3>{patient ? "Correct patient" : "Add synthetic patient"}</h3>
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
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save patient"}
      </button>
    </form>
  );
}

function PatientDetails({
  clinic,
  id,
  onSaved,
  onClose,
}: {
  clinic: Clinic;
  id: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [patient, setPatient] = useState<Patient | null>(null);
  const [policyRevision, setPolicyRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void getPatient(clinic.id, id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPatient(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinic.id, id]);

  return (
    <section
      className="worklist-card patient-panel patient-record"
      aria-label="Patient detail"
    >
      <div className="directory-heading">
        <h3>Patient record</h3>
        <button type="button" onClick={onClose}>
          Close patient
        </button>
      </div>
      {failed ? (
        <p role="alert">Patient could not be loaded. Reopen to retry.</p>
      ) : patient ? (
        <>
          <div className="patient-identity">
            <span className="patient-avatar" aria-hidden="true">
              {patient.firstName.slice(0, 1)}
              {patient.lastName.slice(0, 1)}
            </span>
            <div>
              <h3>
                {patient.firstName} {patient.lastName}
              </h3>
              <p className="small">Synthetic patient</p>
            </div>
            <dl className="patient-facts">
              <div>
                <dt>Date of birth</dt>
                <dd>{patient.dateOfBirth}</dd>
              </div>
              <div>
                <dt>Record revision</dt>
                <dd>{patient.revision}</dd>
              </div>
            </dl>
          </div>
          {clinic.role !== "viewer" && (
            <div className="record-section">
              <PatientForm
                key={patient.revision}
                patient={patient}
                onSave={async (input) => {
                  const updated = await correctPatient(clinic.id, id, {
                    ...input,
                    revision: patient.revision,
                  });
                  setPatient(updated);
                  onSaved();
                }}
              />
            </div>
          )}
          <PolicyWorkspace
            clinic={clinic}
            patientId={patient.id}
            onChanged={() => setPolicyRevision((value) => value + 1)}
          />
          <PatientChecks
            clinic={clinic}
            patient={patient}
            revision={policyRevision}
          />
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
        <p className="workspace-message">No matching patients.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col">Date of birth</th>
                <th scope="col">Revision</th>
              </tr>
            </thead>
            <tbody>
              {page.patients.map((patient) => (
                <tr key={patient.id} data-selected={selected === patient.id}>
                  <td>
                    <button
                      className="patient-name"
                      type="button"
                      aria-expanded={selected === patient.id}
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
                  <td>{patient.dateOfBirth}</td>
                  <td>{patient.revision}</td>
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

export function PatientWorkspace({ clinic }: { clinic: Clinic }) {
  const [query, setQuery] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const cursor = cursors.at(-1) ?? null;

  function refresh() {
    setCursors([null]);
    setRevision((value) => value + 1);
  }

  return (
    <div className="verification-workspace">
      <header className="workspace-heading">
        <div>
          <p className="eyebrow">CLINICAL DIRECTORY</p>
          <h2>Patients</h2>
          <p className="small">Manage synthetic patient records.</p>
        </div>
        <div className="directory-actions">
          <button type="button" onClick={refresh}>
            Refresh
          </button>
          {clinic.role !== "viewer" && (
            <button
              className="directory-primary"
              type="button"
              onClick={() => {
                setSelected(null);
                setAdding((value) => !value);
              }}
            >
              {adding ? "Close form" : "Add patient"}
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
          setSelected(null);
          refresh();
        }}
      >
        <label>
          Patient name
          <input
            name="query"
            placeholder="Search by patient name"
            minLength={2}
            maxLength={100}
          />
        </label>
        <button type="submit">Search</button>
      </form>
      {adding && (
        <section
          className="worklist-card patient-panel"
          aria-label="New patient"
        >
          <PatientForm
            onSave={async (input) => {
              const patient = await createPatient(clinic.id, input);
              setAdding(false);
              setSelected(patient.id);
              refresh();
            }}
          />
        </section>
      )}
      {selected && (
        <PatientDetails
          key={clinic.id + ":" + selected}
          clinic={clinic}
          id={selected}
          onSaved={refresh}
          onClose={() => setSelected(null)}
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
          setSelected(id);
        }}
      />
    </div>
  );
}
