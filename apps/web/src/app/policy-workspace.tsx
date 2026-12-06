"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import { createPolicy, disablePolicy, policyHistory } from "../lib/patients";
import type { Policy, PolicyInput, Relationship } from "../lib/patients";
import { FocusedDialog } from "./focused-dialog";
import { SelectField } from "./select-field";

const members = [
  "TEST-ACTIVE",
  "TEST-INACTIVE",
  "TEST-UNKNOWN",
  "TEST-UNCERTAIN",
] as const;

function PolicyForm({
  clinicId,
  patientId,
  onSaved,
  onCancel,
}: {
  clinicId: string;
  patientId: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [payer, setPayer] = useState("");
  const [relationship, setRelationship] = useState<Relationship>("self");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || blocked) return;
    const data = new FormData(event.currentTarget);
    const read = (key: string) => String(data.get(key) ?? "").trim();
    const memberId = read("memberId");
    const priority = Number(data.get("priority"));
    const payerId =
      payer === "mock" ? "MOCK" : payer === "uhc" ? "87726" : read("payerId");
    const payerName =
      payer === "mock"
        ? "Synthetic mock payer"
        : payer === "uhc"
          ? "UnitedHealthcare"
          : read("payerName");
    if (
      !payer ||
      !payerId ||
      !payerName ||
      !memberId ||
      (payer === "mock" && !members.some((member) => member === memberId)) ||
      (priority !== 1 && priority !== 2 && priority !== 3)
    ) {
      setError("Enter the payer, member ID and insurance priority.");
      return;
    }
    const groupNumber = read("groupNumber");
    const base: Omit<PolicyInput, "relationship"> = {
      payerId,
      payerName,
      memberId,
      priority,
      ...(groupNumber ? { groupNumber } : {}),
    };
    const input: PolicyInput =
      relationship === "self"
        ? { ...base, relationship }
        : {
            ...base,
            relationship,
            subscriberFirstName: read("subscriberFirstName"),
            subscriberLastName: read("subscriberLastName"),
            subscriberDateOfBirth: read("subscriberDateOfBirth"),
          };
    if (
      input.relationship !== "self" &&
      (!input.subscriberFirstName ||
        !input.subscriberLastName ||
        !input.subscriberDateOfBirth)
    ) {
      setError("Enter the policyholder's name and date of birth.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await createPolicy(clinicId, patientId, input);
      onSaved();
    } catch (failure) {
      const rejected =
        failure instanceof ApiError &&
        [400, 401, 403, 404, 409, 429].includes(failure.status);
      setBlocked(!rejected);
      setError(
        failure instanceof ApiError && failure.status === 409
          ? "That insurance priority is already in use. Select another priority or review existing insurance."
          : rejected
            ? "Insurance could not be saved. Check the information and your access."
            : "Save not confirmed. Close this form and review insurance before trying again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <FocusedDialog
      title="Add insurance"
      description="Enter synthetic insurance information. No real patient data."
      busy={busy}
      onClose={onCancel}
    >
      <form className="stack" onSubmit={submit}>
        <fieldset disabled={busy} className="intake-fields">
          <h3 className="intake-section-heading">Policy details</h3>
          <div className="ds-field intake-wide">
            <span>Insurance payer</span>
            <SelectField
              label="Insurance payer"
              value={payer}
              onValueChange={setPayer}
              placeholder="Choose a payer"
              required
              disabled={busy}
              options={[
                { value: "uhc", label: "UnitedHealthcare (Stedi sandbox)" },
                { value: "mock", label: "Mock payer (local demo)" },
                { value: "manual", label: "Other synthetic payer" },
              ]}
            />
          </div>
          {payer === "manual" && (
            <>
              <label>
                Payer name
                <input name="payerName" maxLength={160} required />
              </label>
              <label>
                Payer ID
                <input name="payerId" maxLength={80} required />
              </label>
              <p className="small intake-wide">
                Insurance can be recorded, but this payer is not enabled for
                external verification.
              </p>
            </>
          )}
          {payer === "mock" ? (
            <div className="ds-field intake-wide">
              <span>Member ID</span>
              <SelectField
                label="Member ID"
                name="memberId"
                defaultValue={members[0]}
                required
                disabled={busy}
                options={members.map((member) => ({
                  value: member,
                  label: member,
                }))}
              />
            </div>
          ) : (
            <label className="intake-wide">
              Member ID
              <input
                key={payer}
                name="memberId"
                maxLength={100}
                placeholder={payer === "uhc" ? "UHC202649" : undefined}
                required
              />
            </label>
          )}
          {payer === "uhc" && (
            <p className="small intake-wide">
              Stedi sandbox requires John Doe, born Jan 1, 1970, member ID
              UHC202649 and clinic NPI 1999999984. Leave group number blank.
              Dependent and benefit checks are not supported for this payer yet.
            </p>
          )}
          <label>
            Group number (optional)
            <input name="groupNumber" maxLength={100} />
          </label>
          <div className="ds-field">
            <span>Insurance priority</span>
            <SelectField
              label="Insurance priority"
              name="priority"
              defaultValue="1"
              required
              disabled={busy}
              options={[
                { value: "1", label: "Primary" },
                { value: "2", label: "Secondary" },
                { value: "3", label: "Tertiary" },
              ]}
            />
          </div>
          <h3 className="intake-section-heading">Policyholder</h3>
          <div className="ds-field intake-wide">
            <span>Patient relationship to policyholder</span>
            <SelectField
              label="Patient relationship to policyholder"
              value={relationship}
              onValueChange={(value) => setRelationship(value as Relationship)}
              disabled={busy}
              options={[
                { value: "self", label: "Self" },
                { value: "spouse", label: "Spouse" },
                { value: "child", label: "Child" },
                { value: "other", label: "Other" },
              ]}
            />
          </div>
          {relationship !== "self" && (
            <>
              <p className="small intake-wide">
                Enter the subscriber details exactly as recorded by the payer.
              </p>
              <label>
                Policyholder first name
                <input name="subscriberFirstName" maxLength={100} required />
              </label>
              <label>
                Policyholder last name
                <input name="subscriberLastName" maxLength={100} required />
              </label>
              <label>
                Policyholder date of birth
                <input
                  name="subscriberDateOfBirth"
                  type="date"
                  min="1900-01-01"
                  max={new Date().toISOString().slice(0, 10)}
                  required
                />
              </label>
            </>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer className="focused-dialog-actions">
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" disabled={busy || blocked}>
            {busy ? "Saving…" : "Save insurance"}
          </button>
        </footer>
      </form>
    </FocusedDialog>
  );
}

function PolicyPage({
  clinic,
  patientId,
  cursor,
  previous,
  next,
  onChanged,
}: {
  clinic: Clinic;
  patientId: string;
  cursor: string | null;
  previous: (() => void) | undefined;
  next: (cursor: string) => void;
  onChanged: () => void;
}) {
  const [page, setPage] = useState<{
    policies: Policy[];
    nextCursor: string | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void policyHistory(clinic.id, patientId, cursor, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [clinic.id, patientId, cursor]);

  async function disable(id: string) {
    if (pending.current || clinic.role === "viewer") return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await disablePolicy(clinic.id, patientId, id);
      onChanged();
    } catch {
      setError("Disable not confirmed. Refresh before retrying.");
    } finally {
      pending.current = false;
      setBusy(false);
      setConfirm(null);
    }
  }

  if (failed) return <p role="alert">Policy history unavailable.</p>;
  if (!page) return <output>Loading policies…</output>;
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {page.policies.length === 0 ? (
        <div className="verification-empty">
          <h3>No insurance policies yet</h3>
          <p>Insurance added to this patient will appear here.</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Payer</th>
                <th scope="col">Member</th>
                <th scope="col">Priority</th>
                <th scope="col">Status</th>
                {clinic.role !== "viewer" && <th scope="col">Action</th>}
              </tr>
            </thead>
            <tbody>
              {page.policies.map((policy) => (
                <tr key={policy.id}>
                  <td>{policy.payerName}</td>
                  <td>{policy.maskedMemberId}</td>
                  <td>
                    {["Primary", "Secondary", "Tertiary"][policy.priority - 1]}
                  </td>
                  <td>
                    <span
                      className="policy-state"
                      data-enabled={policy.enabled}
                    >
                      {!policy.enabled
                        ? "Disabled"
                        : policy.sourceReviewRequired
                          ? "Source needs review"
                          : "Enabled"}
                    </span>
                  </td>
                  {clinic.role !== "viewer" && (
                    <td>
                      {policy.enabled &&
                        (confirm === policy.id ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void disable(policy.id)}
                            >
                              Confirm disable
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirm(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirm(policy.id)}
                          >
                            Disable
                          </button>
                        ))}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="workspace-pagination">
        <button type="button" disabled={busy || !previous} onClick={previous}>
          Previous
        </button>
        <button
          type="button"
          disabled={busy || !page.nextCursor}
          onClick={() => {
            if (page.nextCursor) next(page.nextCursor);
          }}
        >
          Next
        </button>
      </div>
    </>
  );
}

export function PolicyWorkspace({
  clinic,
  patientId,
  onChanged,
  onVerify,
  onboarding,
  onFinishOnboarding,
}: {
  clinic: Clinic;
  patientId: string;
  onChanged: () => void;
  onVerify: () => void;
  onboarding: boolean;
  onFinishOnboarding: () => void;
}) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(onboarding && clinic.role !== "viewer");
  const [saved, setSaved] = useState(false);
  const cursor = cursors.at(-1) ?? null;

  function refresh() {
    onChanged();
    setCursors([null]);
    setRevision((value) => value + 1);
  }

  return (
    <section className="stack record-section" aria-label="Insurance policies">
      {onboarding && clinic.role !== "viewer" && (
        <div className="worklist-card patient-panel onboarding-panel">
          <p className="eyebrow">STEP 2 OF 2</p>
          <h3>Add insurance coverage</h3>
          <p className="small">
            The patient record is saved. Add a policy now to prepare a coverage
            check, or return to insurance later.
          </p>
          <div className="directory-actions">
            <button
              type="button"
              className="directory-primary"
              onClick={() => setAdding(true)}
            >
              Add insurance
            </button>
            <button type="button" onClick={onFinishOnboarding}>
              Skip for now
            </button>
          </div>
        </div>
      )}
      <div className="directory-heading">
        <div>
          <h3>Insurance policies</h3>
          <p className="small">Coverage records and policy history.</p>
        </div>
        <div className="directory-actions">
          <button className="secondary" type="button" onClick={refresh}>
            Refresh policies
          </button>
          {clinic.role !== "viewer" && !onboarding && (
            <button
              className="directory-primary"
              type="button"
              onClick={() => setAdding(true)}
            >
              Add insurance
            </button>
          )}
        </div>
      </div>
      {saved && (
        <div className="profile-notice policy-saved">
          <output>Insurance saved.</output>
          <button
            type="button"
            className="directory-primary"
            onClick={onVerify}
          >
            Continue to verification
          </button>
        </div>
      )}
      {adding && clinic.role !== "viewer" && (
        <PolicyForm
          clinicId={clinic.id}
          patientId={patientId}
          onCancel={() => {
            setAdding(false);
            refresh();
          }}
          onSaved={() => {
            setAdding(false);
            setSaved(true);
            onFinishOnboarding();
            refresh();
          }}
        />
      )}
      <PolicyPage
        key={clinic.id + ":" + patientId + ":" + revision + ":" + cursor}
        clinic={clinic}
        patientId={patientId}
        cursor={cursor}
        previous={
          cursors.length > 1
            ? () => setCursors((items) => items.slice(0, -1))
            : undefined
        }
        next={(value) => setCursors((items) => [...items, value])}
        onChanged={refresh}
      />
    </section>
  );
}
