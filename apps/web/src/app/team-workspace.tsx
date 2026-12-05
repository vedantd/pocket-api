"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Clinic, ClinicRole } from "../lib/api";
import {
  inviteMember,
  listMembers,
  removeMember,
  updateMember,
} from "../lib/team";
import type { InvitableRole, Member, MemberPage } from "../lib/team";
import "./workspace.css";
import "./patient.css";
import "./operations.css";

function InviteForm({ clinic }: { clinic: Clinic }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email")).trim().toLowerCase();
    const role = String(data.get("role"));
    if (
      !email.endsWith(".invalid") ||
      ![
        "staff",
        "viewer",
        ...(clinic.role === "owner" ? ["administrator"] : []),
      ].includes(role)
    ) {
      setFeedback("Use a synthetic .invalid email and an allowed role.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setFeedback("");
    try {
      const result = await inviteMember(
        clinic.id,
        email,
        role as InvitableRole,
      );
      setFeedback(
        result.delivered
          ? "Invitation sent. Retrieve the code from the local test mailbox."
          : "Invitation created, but email delivery was not confirmed.",
      );
      form.reset();
    } catch {
      setFeedback("Invitation not confirmed. Review before trying again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="stack invite-form" onSubmit={submit}>
      <div>
        <h3>Invite synthetic team member</h3>
        <p className="small">Assign access before sending an invitation.</p>
      </div>
      <label>
        Email
        <input name="email" type="email" maxLength={254} required />
      </label>
      <label>
        Role
        <select name="role">
          <option value="viewer">Viewer</option>
          <option value="staff">Staff</option>
          {clinic.role === "owner" && (
            <option value="administrator">Administrator</option>
          )}
        </select>
      </label>
      <button type="submit" disabled={busy}>
        Send invitation
      </button>
      {feedback && <output>{feedback}</output>}
    </form>
  );
}

function MemberActions({
  clinic,
  member,
  actorId,
  onChanged,
}: {
  clinic: Clinic;
  member: Member;
  actorId: string;
  onChanged: () => void;
}) {
  const [role, setRole] = useState(member.role);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const roles: ClinicRole[] =
    clinic.role === "owner"
      ? ["owner", "administrator", "staff", "viewer"]
      : ["staff", "viewer"];

  async function mutate(operation: () => Promise<unknown>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
      onChanged();
    } catch {
      setError("Change not confirmed. Refresh and check permissions.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (member.userId === actorId || !roles.includes(member.role)) {
    return <span className="small">Protected in this view</span>;
  }

  return (
    <div className="stack member-actions">
      <label>
        New role
        <select
          value={role}
          disabled={busy || confirm}
          onChange={(event) => setRole(event.target.value as ClinicRole)}
        >
          {roles.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={busy || confirm || role === member.role}
        onClick={() =>
          void mutate(() => updateMember(clinic.id, member.userId, role))
        }
      >
        Save role
      </button>
      {confirm ? (
        <>
          <button
            className="operations-danger"
            type="button"
            disabled={busy}
            onClick={() =>
              void mutate(() => removeMember(clinic.id, member.userId))
            }
          >
            Confirm removal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirm(false)}
          >
            Keep member
          </button>
        </>
      ) : (
        <button
          className="operations-danger"
          type="button"
          disabled={busy}
          onClick={() => setConfirm(true)}
        >
          Remove member
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Members({
  clinic,
  actorId,
  cursor,
  previous,
  next,
  refresh,
}: {
  clinic: Clinic;
  actorId: string;
  cursor: string | null;
  previous: (() => void) | undefined;
  next: (id: string) => void;
  refresh: () => void;
}) {
  const [page, setPage] = useState<MemberPage | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void listMembers(clinic.id, cursor, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPage(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [clinic.id, cursor]);

  if (error) return <p role="alert">Team unavailable. Refresh access.</p>;
  if (!page) return <output>Loading members…</output>;
  return (
    <section className="worklist-card" aria-label="Clinic members">
      <div className="worklist-title">
        <h3>Clinic members</h3>
        <span>{page.members.length} on this page</span>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Member</th>
              <th scope="col">Role</th>
              <th scope="col">Manage access</th>
            </tr>
          </thead>
          <tbody>
            {page.members.map((member) => (
              <tr key={member.userId}>
                <td>
                  <div className="member-identity">
                    <span className="member-avatar" aria-hidden="true">
                      {member.email.slice(0, 1).toUpperCase()}
                    </span>
                    <div>
                      <strong>{member.email}</strong>
                      {member.userId === actorId && <small>Your account</small>}
                    </div>
                  </div>
                </td>
                <td>
                  <span className="operations-pill" data-state={member.role}>
                    {member.role}
                  </span>
                </td>
                <td>
                  <MemberActions
                    clinic={clinic}
                    member={member}
                    actorId={actorId}
                    onChanged={refresh}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="workspace-pagination">
        <button type="button" disabled={!previous} onClick={previous}>
          Previous
        </button>
        <button
          type="button"
          disabled={!page.nextCursor}
          onClick={() => {
            if (page.nextCursor) next(page.nextCursor);
          }}
        >
          Next
        </button>
      </div>
    </section>
  );
}

export function TeamWorkspace({
  clinic,
  actorId,
}: {
  clinic: Clinic;
  actorId: string;
}) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const cursor = cursors.at(-1) ?? null;

  function refresh() {
    setCursors([null]);
    setRevision((value) => value + 1);
  }

  if (clinic.role !== "owner" && clinic.role !== "administrator") {
    return <p role="alert">Team management requires administrator access.</p>;
  }
  return (
    <div className="verification-workspace">
      <header className="workspace-heading">
        <div>
          <p className="eyebrow">ACCESS CONTROL</p>
          <h2>Team</h2>
          <p className="small">Manage clinic memberships and access roles.</p>
        </div>
        <button type="button" onClick={refresh}>
          Refresh
        </button>
      </header>
      <div className="worklist-card patient-panel">
        <InviteForm clinic={clinic} />
      </div>
      <Members
        key={clinic.id + ":" + revision + ":" + cursor}
        clinic={clinic}
        actorId={actorId}
        cursor={cursor}
        previous={
          cursors.length > 1
            ? () => setCursors((items) => items.slice(0, -1))
            : undefined
        }
        next={(value) => setCursors((items) => [...items, value])}
        refresh={refresh}
      />
    </div>
  );
}
