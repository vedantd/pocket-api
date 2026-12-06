"use client";

import { useEffect, useState } from "react";
import type { Clinic } from "../lib/api";
import { listPolicies } from "../lib/patients";
import type { Policy } from "../lib/patients";

export function PatientCoverageSummary({
  clinic,
  patientId,
  onInsurance,
}: {
  clinic: Clinic;
  patientId: string;
  onInsurance: () => void;
}) {
  const [policies, setPolicies] = useState<Policy[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void listPolicies(clinic.id, patientId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.policies.some((policy) => policy.patientId !== patientId)) {
          setFailed(true);
          return;
        }
        setPolicies(result.policies.filter((policy) => policy.enabled));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinic.id, patientId]);

  return (
    <section className="worklist-card patient-panel coverage-summary">
      <div>
        <h3>Insurance on file</h3>
        <p className="small">Recorded policies, not verified coverage.</p>
      </div>
      {failed ? (
        <p role="alert">Insurance information unavailable.</p>
      ) : !policies ? (
        <output>Loading insurance…</output>
      ) : policies.length === 0 ? (
        <p className="small">No enabled insurance policies on file.</p>
      ) : (
        <div className="coverage-summary-list">
          {policies.map((policy) => (
            <div className="coverage-summary-row" key={policy.id}>
              <div>
                <strong>{policy.payerName}</strong>
                <p className="small">{policy.maskedMemberId}</p>
              </div>
              <span className="policy-state">
                {policy.sourceReviewRequired
                  ? "Source needs review"
                  : "On file"}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="directory-actions">
        <button type="button" onClick={onInsurance}>
          {clinic.role === "viewer" ? "View insurance" : "Manage insurance"}
        </button>
      </div>
    </section>
  );
}
