"use client";

import { useEffect, useRef, useState } from "react";
import {
  listActiveSessions,
  revokeOtherSessions,
  revokeSession,
} from "../lib/api";
import type { ActiveSession } from "../lib/api";

export function ActiveSessions() {
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void listActiveSessions(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setSessions(result.sessions);
          setTruncated(result.truncated);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("Unable to load active sessions.");
        }
      });
    return () => controller.abort();
  }, []);

  async function perform(action: () => Promise<void>, success = "") {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setTarget(null);
      const result = await listActiveSessions();
      setSessions(result.sessions);
      setTruncated(result.truncated);
      setNotice(success);
    } catch {
      setError(
        "Unable to complete the session request. Refresh and try again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="stack security-section" aria-label="Active sessions">
      <h3>Active sessions</h3>
      <p className="small">
        Review active sign-ins and sign out sessions you no longer use.
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && <output>{notice}</output>}
      {sessions === null && !error && <p>Loading sessions…</p>}
      {sessions?.map((session) => (
        <div key={session.id} className="selection security-session">
          <div className="security-method">
            <strong>
              {session.current ? "Current session" : "Other session"}
            </strong>
            {session.current && (
              <span className="security-state" data-enabled="true">
                This device
              </span>
            )}
          </div>
          <span>Signed in {new Date(session.createdAt).toLocaleString()}</span>
          <span>Expires {new Date(session.expiresAt).toLocaleString()}</span>
          {!session.current && (
            <button
              type="button"
              className="secondary"
              disabled={busy || target !== null}
              onClick={() => setTarget(session.id)}
            >
              Revoke session
            </button>
          )}
        </div>
      ))}
      {truncated && (
        <p className="small">
          Showing up to 100 sessions. You can revoke all other sessions.
        </p>
      )}
      {target !== null && (
        <div className="selection security-confirmation">
          <p>
            {target === "all"
              ? "Sign out all other sessions? This session will remain active."
              : "Revoke this session?"}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void perform(
                target === "all"
                  ? revokeOtherSessions
                  : () => revokeSession(target),
                "Session access revoked.",
              )
            }
          >
            Confirm revocation
          </button>
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => setTarget(null)}
          >
            Cancel revocation
          </button>
        </div>
      )}
      <button
        className="secondary"
        type="button"
        disabled={busy || target !== null}
        onClick={() => void perform(async () => {})}
      >
        Refresh sessions
      </button>
      {(truncated || sessions?.some((session) => !session.current)) && (
        <button
          className="secondary"
          type="button"
          disabled={busy || target !== null}
          onClick={() => setTarget("all")}
        >
          Sign out all other sessions
        </button>
      )}
    </section>
  );
}
