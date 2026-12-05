"use client";

import { useEffect, useState } from "react";
import type { Clinic } from "../lib/api";
import { listPolicies } from "../lib/patients";
import type { Patient, Policy } from "../lib/patients";
import type { Submission } from "../lib/verifications";
import { AppointmentForm } from "./appointment-form";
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

  const policies = loaded?.revision === revision ? loaded.policies : null;
  if (clinic.role === "viewer") return null;
  return (
    <section className="stack record-section" aria-label="Patient eligibility">
      <div>
        <h3>Clinical actions</h3>
        <p className="small">Verify coverage or schedule a visit.</p>
      </div>
      {accepted && (
        <output className="selection">
          Check accepted: {accepted.id}. Open Verifications to track its status.
        </output>
      )}
      {error ? (
        <p role="alert">
          Enabled policies unavailable. Use Refresh policies to try again.
        </p>
      ) : policies ? (
        <div className="clinical-actions">
          <VerificationSubmit
            clinic={clinic}
            patient={patient}
            policies={policies}
            onAccepted={setAccepted}
          />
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
