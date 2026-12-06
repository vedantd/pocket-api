"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  confirmGoogleLink,
  getSignInMethods,
  startGoogleLink,
} from "../lib/api";
import type { SignInMethods } from "../lib/api";
import { ActiveSessions } from "./active-sessions";
import { EntryFrame } from "./entry-frame";

interface Props {
  email: string;
  googleEnabled: boolean;
  linkReady: boolean;
  onDismissLink: () => void;
  onClose: () => void;
}

export function AccountSecurity({
  email,
  googleEnabled,
  linkReady,
  onDismissLink,
  onClose,
}: Props) {
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void getSignInMethods(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setMethods(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("Unable to load your sign-in methods.");
        }
      });
    return () => controller.abort();
  }, []);

  async function run(operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch {
      setError(
        "Unable to complete the request. Verify your credentials and try again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get("password") ?? "");
    form.reset();
    void run(async () => {
      window.location.assign(await startGoogleLink(password));
    });
  }

  return (
    <EntryFrame mode="account">
      <section
        className="stack security-workspace"
        aria-label="Account security"
      >
        <p className="eyebrow">ACCOUNT</p>
        <h2>Security &amp; sign-in</h2>
        <p className="small">{email}</p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {notice && <output>{notice}</output>}
        {methods && (
          <section className="security-section" aria-label="Sign-in methods">
            <h3>Sign-in methods</h3>
            <div className="security-method">
              <strong>Password</strong>
              <span className="security-state" data-enabled={methods.password}>
                {methods.password ? "Configured" : "Not configured"}
              </span>
            </div>
            <div className="security-method">
              <strong>Google</strong>
              <span className="security-state" data-enabled={methods.google}>
                {methods.google ? "Connected" : "Not connected"}
              </span>
            </div>
          </section>
        )}
        {linkReady ? (
          <div className="stack">
            <p>Confirm adding Google as a sign-in method for this account.</p>
            <button
              type="button"
              className="directory-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await confirmGoogleLink();
                  onDismissLink();
                  setMethods(await getSignInMethods());
                  setNotice("Google sign-in connected.");
                })
              }
            >
              Confirm Google connection
            </button>
            <button
              className="secondary"
              type="button"
              disabled={busy}
              onClick={onDismissLink}
            >
              Cancel
            </button>
          </div>
        ) : googleEnabled && methods?.password && !methods.google ? (
          <form className="stack" onSubmit={start}>
            <p>
              Verify your password to connect a Google account with the same
              email address.
            </p>
            <label>
              Current password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                minLength={12}
                maxLength={128}
                required
              />
            </label>
            <button type="submit" disabled={busy}>
              Connect Google
            </button>
          </form>
        ) : null}
        {!linkReady && <ActiveSessions />}
        <button
          className="secondary"
          type="button"
          disabled={busy}
          onClick={onClose}
        >
          Back to clinics
        </button>
      </section>
    </EntryFrame>
  );
}
