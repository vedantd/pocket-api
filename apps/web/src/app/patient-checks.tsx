"use client";

import { useEffect, useState } from "react";
import type { Clinic } from "../lib/api";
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
}: {
  clinic: Clinic;
  patient: Patient;
  revision: number;
}) {
  const [loaded, setLoaded] = useState<{
    revision: number;
    policies: Policy[];
  } | null>(null);
  const [error, setError] = useState(false);
  const [accepted, setAccepted] = useState<Submission | null>(null);
  const [creating, setCreating] = useState(false);
  const [locked, setLocked] = useState(false);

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
          Enabled policies unavailable. Use Refresh policies to try again.
        </p>
      ) : policies?.length === 0 &&
        loaded?.policies.some((p) => p.sourceReviewRequired) ? (
        <p role="alert">Insurance source needs review before new checks.</p>
      ) : policies ? (
        <div className="clinical-actions">
          {!accepted && (
            <button
              type="button"
              className="directory-primary"
              onClick={() => setCreating(true)}
            >
              New verification
            </button>
          )}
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
          <AppointmentForm
            clinic={clinic}
            patient={patient}
            policies={policies}
          />
        </div>
      ) : (
        <output>Loading enabled policies…</output>
      )}
    </section>
  );
}
