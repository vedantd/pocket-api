"use client";

import { useEffect, useState } from "react";
import type { Clinic } from "../lib/api";
import {
  benefitValue,
  fetchVerification,
  statusLabel,
} from "../lib/verifications";
import type { VerificationDetail as Detail } from "../lib/verifications";

import { LinkedCheck } from "./linked-check";

function Result({ clinic, id }: { clinic: Clinic; id: string }) {
  const clinicId = clinic.id;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const next = await fetchVerification(clinicId, id, controller.signal);
        if (controller.signal.aborted) return;
        setDetail(next);
        if (
          next.executionState === "QUEUED" ||
          next.executionState === "PROCESSING"
        ) {
          timer = setTimeout(() => void load(), 3000);
        }
      } catch {
        if (!controller.signal.aborted) {
          setDetail(null);
          setError(true);
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [clinicId, id]);

  if (error) {
    return <p role="alert">Result unavailable. Refresh to try again.</p>;
  }
  if (!detail) return <output>Loading verification…</output>;
  return (
    <>
      <div className="stack">
        <h3>{statusLabel(detail)}</h3>
        <p>Check type: {detail.kind}</p>
        <p>Service date: {detail.serviceDate}</p>
        <p>Patient record revision: {detail.patientRevision}</p>
        <p className="small">Check ID: {detail.id}</p>
        {detail.parentId && (
          <p className="small">Recheck of: {detail.parentId}</p>
        )}
        {detail.failureCode && (
          <p>Review reason: {detail.failureCode.replaceAll("_", " ")}</p>
        )}
        {detail.evidence ? (
          <>
            <p>Provider: {detail.evidence.provider}</p>
            <p>Effective: {detail.evidence.effectiveDate ?? "Unavailable"}</p>
            <p>
              Termination: {detail.evidence.terminationDate ?? "Unavailable"}
            </p>
          </>
        ) : (
          <p>No normalized coverage evidence available.</p>
        )}
      </div>
      {detail.kind === "BENEFITS" && (
        <>
          <h3>Benefits</h3>
          {!detail.benefits ? (
            <p>Benefits unavailable.</p>
          ) : detail.benefits.items.length === 0 ? (
            <p>No benefit items returned.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Benefit</th>
                    <th scope="col">Network</th>
                    <th scope="col">Level</th>
                    <th scope="col">Period</th>
                    <th scope="col">Total</th>
                    <th scope="col">Remaining</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.benefits.items.map((item) => (
                    <tr
                      key={[
                        item.metric,
                        item.network,
                        item.coverageLevel,
                        item.period,
                      ].join(":")}
                    >
                      <td>{item.metric.replaceAll("_", " ")}</td>
                      <td>{item.network.replaceAll("_", " ")}</td>
                      <td>{item.coverageLevel}</td>
                      <td>{item.period.replaceAll("_", " ")}</td>
                      <td>{benefitValue(item.metric, item.total)}</td>
                      <td>{benefitValue(item.metric, item.remaining)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {detail.appointmentId &&
        detail.executionState !== "QUEUED" &&
        detail.executionState !== "PROCESSING" && (
          <LinkedCheck
            clinic={clinic}
            target={{ appointmentId: detail.appointmentId }}
            parentId={detail.id}
            fixedKind={detail.kind}
          />
        )}
      {!detail.appointmentId &&
        detail.executionState !== "QUEUED" &&
        detail.executionState !== "PROCESSING" &&
        (detail.serviceType === "PT" ||
          detail.serviceType === "OT" ||
          detail.serviceType === "ST") && (
          <LinkedCheck
            clinic={clinic}
            target={{
              patientId: detail.patientId,
              policyId: detail.policyId,
              serviceDate: detail.serviceDate,
              serviceType: detail.serviceType,
            }}
            parentId={detail.id}
            fixedKind={detail.kind}
          />
        )}
      <p className="small">
        Synthetic verification only. Coverage does not guarantee payment.
      </p>
    </>
  );
}

export function VerificationDetailPanel({
  clinic,
  id,
  onClose,
}: {
  clinic: Clinic;
  id: string;
  onClose: () => void;
}) {
  const [revision, setRevision] = useState(0);
  return (
    <section
      className="worklist-card patient-panel"
      aria-label="Verification detail"
    >
      <div className="workspace-heading">
        <h3>Verification detail</h3>
        <button type="button" onClick={() => setRevision((value) => value + 1)}>
          Refresh result
        </button>
        <button type="button" onClick={onClose}>
          Close result
        </button>
      </div>
      <Result
        key={clinic.id + ":" + id + ":" + revision}
        clinic={clinic}
        id={id}
      />
    </section>
  );
}
