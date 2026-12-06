"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../lib/api";
import type { Clinic, ClinicRole } from "../lib/api";
import {
  inviteMember,
  listMembers,
  removeMember,
  updateMember,
} from "../lib/team";
import type { InvitableRole, Member, MemberPage } from "../lib/team";
import { FocusedDialog } from "./focused-dialog";
import { SelectField } from "./select-field";
import "./workspace.css";
import "./patient.css";
import "./operations.css";

function InviteForm({
  clinic,
  onClose,
  onSaved,
}: {
  clinic: Clinic;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || blocked) return;
    const data = new FormData(event.currentTarget);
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
      setError("Use a synthetic .invalid email and an allowed role.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await inviteMember(
        clinic.id,
        email,
        role as InvitableRole,
      );
      onSaved(
        result.delivered
          ? "Invitation sent. Retrieve the code from the local test mailbox."
          : "Invitation created, but email delivery was not confirmed.",
      );
    } catch (failure) {
      const rejected =
        failure instanceof ApiError &&
        [400, 401, 403, 404, 409, 429].includes(failure.status);
      setBlocked(!rejected);
      setError(
        rejected
          ? "Invitation rejected. Check the email, role and your access."
          : "Invitation not confirmed. Review the test mailbox before trying again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <FocusedDialog
      title="Invite team member"
      description="Use a synthetic email ending in .invalid."
      busy={busy}
      onClose={onClose}
    >
      <form className="stack" onSubmit={submit}>
        <fieldset disabled={busy || blocked}>
          <label>
            Email
            <input name="email" type="email" maxLength={254} required />
          </label>
          <div className="ds-field">
            <span>Role</span>
            <SelectField
              label="Role"
              name="role"
              defaultValue="viewer"
              disabled={busy || blocked}
              options={[
                { value: "viewer", label: "Viewer" },
                { value: "staff", label: "Staff" },
                ...(clinic.role === "owner"
                  ? [{ value: "administrator", label: "Administrator" }]
                  : []),
              ]}
            />
          </div>
          <p className="small">
            Viewers read clinic records. Staff manage patients and requests.
            Administrators manage staff access.
          </p>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer className="focused-dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy || blocked}>
            {busy ? "Sending…" : "Send invitation"}
          </button>
        </footer>
      </form>
    </FocusedDialog>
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
  onChanged: (message: string) => void;
}) {
  const [mode, setMode] = useState<"role" | "remove" | null>(null);
  const [role, setRole] = useState(member.role);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const roles: ClinicRole[] =
    clinic.role === "owner"
      ? ["owner", "administrator", "staff", "viewer"]
      : ["staff", "viewer"];

  async function mutate(operation: () => Promise<unknown>, message: string) {
    if (pending.current || blocked) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
      setMode(null);
      onChanged(message);
    } catch {
      setBlocked(true);
      setError("Change not confirmed. Close and refresh before trying again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function open(next: "role" | "remove") {
    setRole(member.role);
    setError("");
    setMode(next);
  }

  if (member.userId === actorId || !roles.includes(member.role)) {
    return <span className="small">Protected in this view</span>;
  }

  return (
    <div className="directory-actions member-row-actions">
      <button type="button" disabled={blocked} onClick={() => open("role")}>
        Change role
      </button>
      <button
        className="operations-danger"
        type="button"
        disabled={blocked}
        onClick={() => open("remove")}
      >
        Remove member
      </button>
      {blocked && !mode && (
        <p role="alert">Refresh before making another change.</p>
      )}
      {mode && (
        <FocusedDialog
          title={mode === "role" ? "Change member role" : "Remove member"}
          description={member.email}
          busy={busy}
          onClose={() => setMode(null)}
        >
          <div className="stack">
            {mode === "role" ? (
              <div className="ds-field">
                <span>New role</span>
                <SelectField
                  label="New role"
                  value={role}
                  disabled={busy || blocked}
                  onValueChange={(value) => setRole(value as ClinicRole)}
                  options={roles.map((value) => ({
                    value,
                    label: value[0]?.toUpperCase() + value.slice(1),
                  }))}
                />
              </div>
            ) : (
              <p>This member will lose access to this clinic.</p>
            )}
            {error && <p role="alert">{error}</p>}
            <footer className="focused-dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setMode(null)}
              >
                Cancel
              </button>
              {mode === "role" ? (
                <button
                  type="button"
                  className="directory-primary"
                  disabled={busy || blocked || role === member.role}
                  onClick={() =>
                    void mutate(
                      () => updateMember(clinic.id, member.userId, role),
                      "Member role updated.",
                    )
                  }
                >
                  {busy ? "Saving…" : "Save role"}
                </button>
              ) : (
                <button
                  className="operations-danger"
                  type="button"
                  disabled={busy || blocked}
                  onClick={() =>
                    void mutate(
                      () => removeMember(clinic.id, member.userId),
                      "Member removed.",
                    )
                  }
                >
                  {busy ? "Removing…" : "Confirm removal"}
                </button>
              )}
            </footer>
          </div>
        </FocusedDialog>
      )}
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
  refresh: (message: string) => void;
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
  if (!page) {
    return (
      <div className="worklist-card workspace-loading" aria-busy="true">
        <output>Loading members…</output>
        <div className="loading-placeholder" aria-hidden="true" />
        <div className="loading-placeholder" aria-hidden="true" />
      </div>
    );
  }
  return (
    <section className="worklist-card admin-worklist" aria-label="Clinic members">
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
        <span>{page.members.length} on this page</span>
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
  const [inviting, setInviting] = useState(false);
  const [notice, setNotice] = useState("");
  const cursor = cursors.at(-1) ?? null;

  function refresh(message = "") {
    setNotice(message);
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
        <div className="workspace-actions">
          <button type="button" onClick={() => refresh()}>
            Refresh
          </button>
          <button
            type="button"
            className="directory-primary"
            onClick={() => setInviting(true)}
          >
            Invite member
          </button>
        </div>
      </header>
      <section className="worklist-card admin-context" aria-label="Access">
        <div>
          <h3>Your clinic access</h3>
          <p className="small">
            Membership changes apply to this clinic only.
          </p>
        </div>
        <span className="operations-pill" data-state={clinic.role}>
          {clinic.role}
        </span>
      </section>
      {notice && <output className="profile-notice">{notice}</output>}
      {inviting && (
        <InviteForm
          clinic={clinic}
          onClose={() => setInviting(false)}
          onSaved={(message) => {
            setInviting(false);
            refresh(message);
          }}
        />
      )}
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
