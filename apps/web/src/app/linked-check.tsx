"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import { submitVerification } from "../lib/verifications";
import type {
  ServiceType,
  Submission,
  VerificationInput,
  VerificationKind,
} from "../lib/verifications";
import { SelectField } from "./select-field";

export function LinkedCheck({
  clinic,
  target,
  parentId,
  fixedKind,
}: {
  clinic: Clinic;
  target:
    | { appointmentId: string }
    | {
        patientId: string;
        policyId: string;
        serviceDate: string;
        serviceType: ServiceType;
      };
  parentId?: string;
  fixedKind?: VerificationKind;
}) {
  const [attempt, setAttempt] = useState<{
    key: string;
    input: VerificationInput;
  } | null>(null);
  const [accepted, setAccepted] = useState<Submission | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  async function send(request: { key: string; input: VerificationInput }) {
    if (pending.current || clinic.role === "viewer") return;
    pending.current = true;
    setBusy(true);
    setError("");
    setAttempt(request);
    try {
      const result = await submitVerification(
        clinic.id,
        request.input,
        request.key,
      );
      setAccepted(result);
      setAttempt(null);
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 409
          ? "Check conflicts with current records. Review the worklist."
          : "Check not confirmed. Retry with the same key or review worklist.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt || pending.current || accepted) return;
    const data = new FormData(event.currentTarget);
    const kind = fixedKind ?? String(data.get("kind"));
    if (kind !== "COVERAGE" && kind !== "BENEFITS") return;
    void send({
      key: crypto.randomUUID(),
      input: {
        ...target,
        kind,
        priority: "NORMAL",
        ...(parentId ? { parentId } : {}),
      },
    });
  }

  if (clinic.role === "viewer") return null;
  return (
    <section className="stack" aria-label="Linked eligibility check">
      <h3>
        {parentId ? "Recheck eligibility" : "Check appointment eligibility"}
      </h3>
      <p className="small">
        {"appointmentId" in target
          ? "Uses the current appointment and policy."
          : "Uses the original service date and policy with current records."}{" "}
        Synthetic provider only.
      </p>
      {accepted ? (
        <output className="selection">
          Check accepted: {accepted.id}. Track it in Verifications.
        </output>
      ) : (
        <form className="stack" onSubmit={submit}>
          {!fixedKind && (
            <div className="ds-field">
              <span>Check type</span>
              <SelectField
                label="Check type"
                name="kind"
                defaultValue="COVERAGE"
                disabled={busy || attempt !== null}
                options={[
                  { value: "COVERAGE", label: "Coverage" },
                  { value: "BENEFITS", label: "Benefits" },
                ]}
              />
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {attempt ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send(attempt)}
            >
              {busy ? "Submitting…" : "Retry same submission"}
            </button>
          ) : (
            <button type="submit" disabled={busy}>
              {parentId ? "Submit recheck" : "Submit appointment check"}
            </button>
          )}
        </form>
      )}
    </section>
  );
}
