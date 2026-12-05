"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic } from "../lib/api";
import { createPolicy, disablePolicy, policyHistory } from "../lib/patients";
import type { Policy } from "../lib/patients";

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
}: {
  clinicId: string;
  patientId: string;
  onSaved: () => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const data = new FormData(event.currentTarget);
    const memberId = String(data.get("memberId"));
    const priority = Number(data.get("priority"));
    if (
      !members.some((member) => member === memberId) ||
      (priority !== 1 && priority !== 2 && priority !== 3)
    ) {
      setError("Select a supported synthetic policy.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await createPolicy(clinicId, patientId, {
        payerId: "MOCK",
        payerName: "Synthetic mock payer",
        memberId,
        relationship: "self",
        priority,
      });
      onSaved();
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 409
          ? "That policy priority is occupied. Review existing policies."
          : "Save not confirmed. Refresh policy history before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <h3>Add synthetic insurance</h3>
      <p className="small">Mock payer · Self subscriber · Test data only</p>
      <label>
        Test member ID
        <select name="memberId" required>
          {members.map((member) => (
            <option key={member} value={member}>
              {member}
            </option>
          ))}
        </select>
      </label>
      <label>
        Policy priority
        <select name="priority" required>
          <option value="1">Primary</option>
          <option value="2">Secondary</option>
          <option value="3">Tertiary</option>
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Add policy"}
      </button>
    </form>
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
        <p>No insurance policies recorded.</p>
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
                      {policy.enabled ? "Enabled" : "Disabled"}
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
}: {
  clinic: Clinic;
  patientId: string;
  onChanged: () => void;
}) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const cursor = cursors.at(-1) ?? null;

  function refresh() {
    onChanged();
    setCursors([null]);
    setRevision((value) => value + 1);
  }

  return (
    <section className="stack record-section" aria-label="Insurance policies">
      <div className="directory-heading">
        <div>
          <h3>Insurance policies</h3>
          <p className="small">Coverage records and policy history.</p>
        </div>
        <div className="directory-actions">
          <button className="secondary" type="button" onClick={refresh}>
            Refresh policies
          </button>
          {clinic.role !== "viewer" && (
            <button
              className="directory-primary"
              type="button"
              onClick={() => setAdding((value) => !value)}
            >
              {adding ? "Close policy form" : "Add policy"}
            </button>
          )}
        </div>
      </div>
      {adding && clinic.role !== "viewer" && (
        <PolicyForm
          clinicId={clinic.id}
          patientId={patientId}
          onSaved={() => {
            setAdding(false);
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
