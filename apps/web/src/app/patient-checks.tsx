"use client";

import { useEffect, useState } from "react";
import type { Clinic } from "../lib/api";
import { appointmentLabel } from "../lib/appointments";
import { listPolicies } from "../lib/patients";
import type { Patient, Policy } from "../lib/patients";
import type { Submission } from "../lib/verifications";
import { AppointmentForm } from "./appointment-form";
import { FocusedDialog } from "./focused-dialog";
import { VerificationDetailPanel } from "./verification-detail";
import { VerificationSubmit } from "./verification-submit";

export function PatientChecks({
  clinic,
  patient,
  revision,
  onInsurance,
}: {
  clinic: Clinic;
  patient: Patient;
  revision: number;
  onInsurance: () => void;
}) {
  const [loaded, setLoaded] = useState<{
    revision: number;
    policies: Policy[];
  } | null>(null);
  const [error, setError] = useState(false);
  const [accepted, setAccepted] = useState<Submission | null>(null);
  const [creating, setCreating] = useState(false);
  const [locked, setLocked] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [scheduleLocked, setScheduleLocked] = useState(false);
  const [appointmentNotice, setAppointmentNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(null);
    setError(false);
    void listPolicies(clinic.id, patient.id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setLoaded({ revision, policies: result.policies });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [clinic.id, patient.id, revision]);

  const policies =
    loaded?.revision === revision
      ? loaded.policies.filter((policy) => !policy.sourceReviewRequired)
      : null;
  if (clinic.role === "viewer") return null;
  if (patient.sourceReviewRequired) {
    return <p role="alert">Patient source needs review before new checks.</p>;
  }
  return (
    <section className="stack record-section" aria-label="Patient eligibility">
      <div>
        <h3>Clinical actions</h3>
        <p className="small">Verify coverage or schedule a visit.</p>
      </div>
      {appointmentNotice && (
        <output className="profile-notice">{appointmentNotice}</output>
      )}
      {accepted && (
        <VerificationDetailPanel
          key={accepted.id}
          clinic={clinic}
          id={accepted.id}
          onClose={() => setAccepted(null)}
        />
      )}
      {error ? (
        <p role="alert">
          Enabled policies unavailable. Return to insurance and refresh
          policies.
        </p>
      ) : policies?.length === 0 &&
        loaded?.policies.some((p) => p.sourceReviewRequired) ? (
        <p role="alert">Insurance source needs review before new checks.</p>
      ) : policies && !policies.some((policy) => policy.enabled) ? (
        <section className="worklist-card patient-panel">
          <h3>Insurance required</h3>
          <p className="small">
            Add an enabled insurance policy before scheduling a visit or
            checking coverage.
          </p>
          <button
            type="button"
            className="directory-primary"
            onClick={onInsurance}
          >
            Manage insurance
          </button>
        </section>
      ) : policies ? (
        <div className="clinical-actions">
          <section className="clinical-action-card">
            <h3>Verify coverage</h3>
            <p className="small">
              Check eligibility or benefits for a service before the visit.
            </p>
            <button
              type="button"
              className="directory-primary"
              onClick={() => setCreating(true)}
            >
              New verification
            </button>
          </section>
          <section className="clinical-action-card">
            <h3>Schedule a visit</h3>
            <p className="small">
              Choose an insurance policy, service and clinic-local appointment
              time.
            </p>
            <button type="button" onClick={() => setScheduling(true)}>
              Schedule appointment
            </button>
          </section>
          {creating && (
            <FocusedDialog
              title="New verification"
              busy={locked}
              onClose={() => setCreating(false)}
            >
              <VerificationSubmit
                clinic={clinic}
                patient={patient}
                policies={policies}
                onLockChange={setLocked}
                onAccepted={(result) => {
                  setCreating(false);
                  setAccepted(result);
                }}
              />
            </FocusedDialog>
          )}
          {scheduling && (
            <FocusedDialog
              title="Schedule a visit"
              description="Confirm the service and appointment time."
              busy={scheduleLocked}
              onClose={() => setScheduling(false)}
            >
              <AppointmentForm
                clinic={clinic}
                patient={patient}
                policies={policies}
                onLockChange={setScheduleLocked}
                onCreated={(appointment) => {
                  setScheduling(false);
                  setAppointmentNotice(
                    "Appointment scheduled: " + appointmentLabel(appointment),
                  );
                }}
                showHeading={false}
              />
            </FocusedDialog>
          )}
        </div>
      ) : (
        <output>Loading enabled policies…</output>
      )}
    </section>
  );
}
