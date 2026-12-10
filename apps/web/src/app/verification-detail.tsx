"use client";

import { useEffect, useRef, useState } from "react";
import type { Clinic } from "../lib/api";
import { benefitValue, fetchVerification } from "../lib/verifications";
import type { VerificationDetail as Detail } from "../lib/verifications";

import { LinkedCheck } from "./linked-check";
import { VerificationStatus } from "./verification-status";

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
  const todayUtc = new Date().toISOString().slice(0, 10);
  const historicalServiceDate =
    Boolean(detail.evidence) &&
    /^\d{4}-\d{2}-\d{2}$/.test(detail.serviceDate) &&
    detail.serviceDate < todayUtc;
  return (
    <>
      <div className="result-summary">
        <div className="result-summary-heading">
          <div>
            <p className="eyebrow">VERIFICATION OUTCOME</p>
            <h3>
              {detail.kind === "BENEFITS" ? "Benefits" : "Coverage"} check
            </h3>
          </div>
          <VerificationStatus check={detail} />
        </div>
        {detail.contextCurrent === false && (
          <p role="alert">
            Patient, policy or appointment context has changed. This check is
            historical and must not be used for the current records.
          </p>
        )}
        {historicalServiceDate && (
          <p className="small" role="note">
            Historical coverage evidence for {detail.serviceDate}. This is not a
            statement of current insurance eligibility.
          </p>
        )}
        <dl className="result-facts result-evidence-grid">
          <div>
            <dt>Service date</dt>
            <dd>{detail.serviceDate}</dd>
          </div>
          <div>
            <dt>Patient record revision</dt>
            <dd>{detail.patientRevision}</dd>
          </div>
          {detail.contextCurrent === false &&
            detail.executionState === "COMPLETED" && (
              <div>
                <dt>Recorded coverage outcome</dt>
                <dd>{detail.coverageState}</dd>
              </div>
            )}
          {detail.evidence && (
            <>
              <div>
                <dt>Provider</dt>
                <dd>{detail.evidence.provider}</dd>
              </div>
              <div>
                <dt>Effective date</dt>
                <dd>{detail.evidence.effectiveDate ?? "Unavailable"}</dd>
              </div>
              <div>
                <dt>Termination date</dt>
                <dd>{detail.evidence.terminationDate ?? "Unavailable"}</dd>
              </div>
            </>
          )}
        </dl>
        {!detail.evidence && (
          <p className="small">No normalized coverage evidence available.</p>
        )}
        {detail.failureCode && (
          <p className="review-reason">
            <strong>Review reason:</strong>{" "}
            {detail.failureCode.replaceAll("_", " ")}
          </p>
        )}
        <div className="result-identifiers">
          <p className="small">Check ID: {detail.id}</p>
          {detail.parentId && (
            <p className="small">Recheck of: {detail.parentId}</p>
          )}
        </div>
      </div>
      {detail.kind === "BENEFITS" && (
        <section className="result-benefits" aria-label="Benefits evidence">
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
        </section>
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
      <p className="result-disclaimer">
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
  const heading = useRef<HTMLHeadingElement>(null);

  // Move focus to the newly opened result, not every polling update.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section
      className="worklist-card patient-panel verification-detail"
      aria-label="Verification detail"
    >
      <div className="workspace-heading">
        <h3 tabIndex={-1} ref={heading}>
          Verification detail
        </h3>
        <div className="workspace-actions">
          <button
            type="button"
            onClick={() => setRevision((value) => value + 1)}
          >
            Refresh result
          </button>
          <button type="button" onClick={onClose}>
            Close result
          </button>
        </div>
      </div>
      <Result
        key={clinic.id + ":" + id + ":" + revision}
        clinic={clinic}
        id={id}
      />
    </section>
  );
}
