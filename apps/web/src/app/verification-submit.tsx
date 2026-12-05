"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import type { Patient, Policy } from "../lib/patients";
import { submitVerification } from "../lib/verifications";
import type {
  ServiceType,
  Submission,
  VerificationInput,
  VerificationKind,
  Priority,
} from "../lib/verifications";
import { SelectField } from "./select-field";

interface Attempt {
  key: string;
  input: VerificationInput;
}

export function VerificationSubmit({
  clinic,
  patient,
  policies,
  onAccepted,
  initialKind,
  onLockChange,
}: {
  clinic: Clinic;
  patient: Patient;
  policies: Policy[];
  onAccepted: (result: Submission) => void;
  initialKind?: VerificationKind | undefined;
  onLockChange?: (locked: boolean) => void;
}) {
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const enabled = policies.filter(
    (policy) =>
      policy.enabled &&
      (initialKind !== "BENEFITS" || policy.payerId === "MOCK") &&
      policy.relationship === "self" &&
      (policy.payerId === "MOCK" ||
        (policy.payerId === "87726" &&
          clinic.npi === "1999999984" &&
          patient.firstName === "John" &&
          patient.lastName === "Doe" &&
          patient.dateOfBirth === "1970-01-01" &&
          policy.maskedMemberId.endsWith("2649") &&
          policy.maskedGroupNumber === null)),
  );
  const [policyId, setPolicyId] = useState("");
  const selected =
    enabled.find((policy) => policy.id === policyId) ?? enabled[0];
  const coverageOnly = selected?.payerId !== "MOCK";

  async function send(request: Attempt) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setAttempt(request);
    onLockChange?.(true);
    try {
      const result = await submitVerification(
        clinic.id,
        request.input,
        request.key,
      );
      setAttempt(null);
      onLockChange?.(false);
      onAccepted(result);
    } catch (failure) {
      if (
        failure instanceof ApiError &&
        [400, 401, 403, 404, 409, 429].includes(failure.status)
      ) {
        setAttempt(null);
        onLockChange?.(false);
        setError(
          failure.status === 409
            ? "Conflicting check. Review the worklist before submitting again."
            : "Request rejected. Review access and selected inputs.",
        );
      } else {
        setError(
          "Outcome unknown. Retry this exact submission with the same key.",
        );
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt || pending.current || clinic.role === "viewer") return;
    const data = new FormData(event.currentTarget);
    const chosenPolicy = String(data.get("policyId"));
    const kind = String(data.get("kind"));
    const priority = String(data.get("priority"));
    const serviceType = String(data.get("serviceType"));
    const serviceDate = String(data.get("serviceDate"));
    if (
      !selected ||
      selected.id !== chosenPolicy ||
      (coverageOnly && kind !== "COVERAGE") ||
      (initialKind !== undefined && kind !== initialKind) ||
      !["COVERAGE", "BENEFITS"].includes(kind) ||
      !["NORMAL", "SAME_DAY"].includes(priority) ||
      !["PT", "OT", "ST"].includes(serviceType) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)
    ) {
      setError("Choose a valid enabled policy, check type and service date.");
      return;
    }
    void send({
      key: crypto.randomUUID(),
      input: {
        kind: kind as VerificationKind,
        priority: priority as Priority,
        patientId: patient.id,
        policyId: chosenPolicy,
        serviceDate,
        serviceType: serviceType as ServiceType,
      },
    });
  }

  if (clinic.role === "viewer") return null;
  if (enabled.length === 0) {
    return (
      <p>
        No supported insurance for verification. Add a mock policy or the
        published Stedi self-subscriber fixture. Other policies can be recorded
        but cannot be verified yet.
      </p>
    );
  }
  return (
    <section className="stack" aria-label="Submit eligibility verification">
      <h3>New verification</h3>
      <p className="small">
        Synthetic provider only. Results are not guarantees of payment.
      </p>
      {error && <p role="alert">{error}</p>}
      <form className="stack" onSubmit={submit}>
        <fieldset disabled={busy || attempt !== null}>
          <div className="ds-field">
            <span>Insurance policy</span>
            <SelectField
              label="Insurance policy"
              name="policyId"
              value={selected?.id ?? ""}
              onValueChange={setPolicyId}
              required
              disabled={busy || attempt !== null}
              options={enabled.map((policy) => ({
                value: policy.id,
                label: `${policy.payerName} · ${policy.maskedMemberId} · ${policy.priority}`,
              }))}
            />
          </div>
          <div className="ds-field">
            <span>Check type</span>
            <SelectField
              label="Check type"
              name="kind"
              key={selected?.id}
              defaultValue={initialKind ?? "COVERAGE"}
              disabled={busy || attempt !== null}
              options={[
                ...(initialKind !== "BENEFITS"
                  ? [{ value: "COVERAGE", label: "Coverage" }]
                  : []),
                ...(!coverageOnly && initialKind !== "COVERAGE"
                  ? [{ value: "BENEFITS", label: "Benefits" }]
                  : []),
              ]}
            />
          </div>
          {coverageOnly && (
            <p className="small">
              Stedi sandbox supports coverage only. The worker validates the
              full fixture and requires explicit sandbox configuration.
            </p>
          )}
          <label>
            Service date
            <input
              name="serviceDate"
              type="date"
              min="1900-01-01"
              max="9998-12-31"
              required
            />
          </label>
          <div className="ds-field">
            <span>Service</span>
            <SelectField
              label="Service"
              name="serviceType"
              defaultValue="PT"
              disabled={busy || attempt !== null}
              options={[
                { value: "PT", label: "Physical therapy" },
                { value: "OT", label: "Occupational therapy" },
                { value: "ST", label: "Speech therapy" },
              ]}
            />
          </div>
          <div className="ds-field">
            <span>Priority</span>
            <SelectField
              label="Priority"
              name="priority"
              defaultValue="NORMAL"
              disabled={busy || attempt !== null}
              options={[
                { value: "NORMAL", label: "Normal" },
                { value: "SAME_DAY", label: "Same day" },
              ]}
            />
          </div>
          <button type="submit">{busy ? "Submitting…" : "Submit check"}</button>
        </fieldset>
      </form>
      {attempt && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void send(attempt)}
        >
          {busy ? "Submitting…" : "Retry same submission"}
        </button>
      )}
    </section>
  );
}
