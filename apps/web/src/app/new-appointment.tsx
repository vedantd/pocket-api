"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { Clinic } from "../lib/api";
import type { Appointment } from "../lib/appointments";
import { listPatients, listPolicies } from "../lib/patients";
import type { Patient, Policy } from "../lib/patients";
import { AppointmentForm } from "./appointment-form";
import { FocusedDialog } from "./focused-dialog";

export function NewAppointment({
  clinic,
  onClose,
  onCreated,
}: {
  clinic: Clinic;
  onClose: () => void;
  onCreated: (appointment: Appointment) => void;
}) {
  const [query, setQuery] = useState("");
  const [patients, setPatients] = useState<Patient[] | null>(null);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [policies, setPolicies] = useState<Policy[] | null>(null);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setPatients(null);
    setError("");
    void listPatients(clinic.id, query, null, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setPatients(page.patients);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load patients.");
      });
    return () => controller.abort();
  }, [clinic.id, query]);

  useEffect(() => {
    if (!patient) return;
    const controller = new AbortController();
    setPolicies(null);
    setError("");
    void listPolicies(clinic.id, patient.id, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setPolicies(page.policies);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load insurance.");
      });
    return () => controller.abort();
  }, [clinic.id, patient]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(
      String(new FormData(event.currentTarget).get("query") ?? "").trim(),
    );
  }

  return (
    <FocusedDialog
      title="New appointment"
      description="Choose a patient, insurance policy and clinic-local visit time."
      busy={locked}
      onClose={onClose}
    >
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {patient ? (
        <div className="stack">
          <div className="selection">
            <strong>
              {patient.firstName} {patient.lastName}
            </strong>
            <span>Date of birth: {patient.dateOfBirth}</span>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setPatient(null);
                setPolicies(null);
                setError("");
              }}
            >
              Change patient
            </button>
          </div>
          {policies ? (
            policies.some((policy) => policy.enabled) ? (
              <AppointmentForm
                clinic={clinic}
                patient={patient}
                policies={policies}
                onCreated={onCreated}
                onLockChange={setLocked}
              />
            ) : (
              <p>
                Add an enabled insurance policy in the patient record first.
              </p>
            )
          ) : !error ? (
            <output>Loading insurance…</output>
          ) : null}
        </div>
      ) : (
        <div className="stack">
          <form className="stack" onSubmit={search}>
            <label>
              Patient name
              <input
                name="query"
                minLength={2}
                maxLength={100}
                defaultValue={query}
              />
            </label>
            <button type="submit">Find patient</button>
          </form>
          {patients?.map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => setPatient(item)}
            >
              {item.firstName} {item.lastName} · {item.dateOfBirth}
            </button>
          ))}
          {patients?.length === 0 && (
            <p>No patients found. Add a patient first.</p>
          )}
          {!patients && !error && <output>Loading patients…</output>}
        </div>
      )}
    </FocusedDialog>
  );
}
