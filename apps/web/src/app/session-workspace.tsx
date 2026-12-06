"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { AccountSecurity } from "./account-security";
import { EntryFrame } from "./entry-frame";
import {
  ApiError,
  completeRegistration,
  createClinic,
  getActor,
  googleSignInConfiguration,
  listClinics,
  login,
  logout,
  startRegistration,
  startGoogleSignIn,
} from "../lib/api";
import type { Actor, Clinic } from "../lib/api";
import { acceptInvitation } from "../lib/team";
import { ClinicShell } from "./clinic-shell";
import { SelectField } from "./select-field";
import { readWorkspaceRoute, workspaceUrl } from "../lib/workspace-route";
import type { WorkspaceRoute } from "../lib/workspace-route";

type Screen = "login" | "register" | "verify";
type Session =
  | { state: "loading" }
  | { state: "anonymous" }
  | { state: "unavailable" }
  | { state: "authenticated"; actor: Actor; clinics: Clinic[] };

function message(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return "Authentication unsuccessful. Check your credentials or sign in again.";
    if (error.status === 403) return "This action is not permitted.";
    if (error.status === 429) return "Too many attempts. Try again later.";
    if (error.status === 409)
      return "The request conflicts with existing data.";
    if (error.status === 400) return "Check the information and try again.";
  }
  return "Unable to complete the request. Please try again.";
}

async function loadSession(signal?: AbortSignal): Promise<Session> {
  try {
    const actor = await getActor(signal);
    const clinics = await listClinics(signal);
    return { state: "authenticated", actor, clinics };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return { state: "anonymous" };
    }
    return { state: "unavailable" };
  }
}

export function SessionWorkspace() {
  const [session, setSession] = useState<Session>({ state: "loading" });
  const [screen, setScreen] = useState<Screen>("login");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(false);
  const [route, setRoute] = useState<WorkspaceRoute>("auto");
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [reviewerMode, setReviewerMode] = useState<boolean | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [linkReady, setLinkReady] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const readRoute = () =>
      setRoute(readWorkspaceRoute(window.location.search));
    readRoute();
    window.addEventListener("popstate", readRoute);
    void loadSession(controller.signal).then((result) => {
      if (!controller.signal.aborted) setSession(result);
    });
    void googleSignInConfiguration(controller.signal)
      .then((config) => {
        if (controller.signal.aborted) return;
        setGoogleEnabled(config.enabled);
        setReviewerMode(config.reviewerMode);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setGoogleEnabled(false);
        setReviewerMode(false);
      });
    const url = new URL(window.location.href);
    const authResult = url.searchParams.get("auth");
    if (authResult === "google-link-ready") {
      setLinkReady(true);
      setSecurityOpen(true);
    }
    if (authResult === "google-error") {
      setError(
        "Google sign-in was unsuccessful. Try again or use your original sign-in method.",
      );
    }
    if (authResult === "google-error" || authResult === "google-link-ready") {
      url.searchParams.delete("auth");
      window.history.replaceState(
        null,
        "",
        url.pathname + url.search + url.hash,
      );
    }
    return () => {
      controller.abort();
      window.removeEventListener("popstate", readRoute);
    };
  }, []);

  const navigate = useCallback((next: WorkspaceRoute, replace = false) => {
    const url = workspaceUrl(next);
    if (window.location.pathname + window.location.search !== url) {
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    setRoute(next);
  }, []);

  useEffect(() => {
    if (
      session.state === "authenticated" &&
      route === "auto" &&
      reviewerMode !== null &&
      session.clinics.length === 1
    ) {
      const clinic = session.clinics[0];
      if (clinic) {
        navigate(
          {
            clinicId: clinic.id,
            view: reviewerMode ? "today" : "verifications",
          },
          true,
        );
      }
    }
  }, [session, route, navigate, reviewerMode]);

  async function refresh() {
    setSession({ state: "loading" });
    const result = await loadSession();
    if (result.state !== "authenticated") {
      setSelected("");
      navigate("auto", true);
    }
    setSession(result);
  }

  async function run(operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (failure) {
      setError(message(failure));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function changeScreen(next: Screen) {
    setScreen(next);
    setError("");
    setNotice("");
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const address = String(data.get("email") ?? email).trim();
    const password = String(data.get("password") ?? "");
    const token = String(data.get("token") ?? "").trim();
    form.reset();
    await run(async () => {
      setEmail(address);
      if (screen === "register") {
        await startRegistration(address);
        changeScreen("verify");
        setNotice("If a registration code was sent, check your mailbox.");
      } else if (screen === "verify") {
        await completeRegistration(token, password);
        changeScreen("login");
        // A generic 204 does not establish that a new account or password was saved.
        setNotice(
          "Try signing in. If you already have an account, use your existing password.",
        );
      } else {
        await login(address, password);
        await refresh();
      }
    });
  }

  async function addClinic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (session.state !== "authenticated") return;
    const data = new FormData(event.currentTarget);
    await run(async () => {
      const clinic = await createClinic(
        String(data.get("name") ?? "").trim(),
        String(data.get("npi") ?? "").trim(),
      );
      const result = await loadSession();
      setSession(result);
      setSelected(clinic.id);
      setCreating(false);
      if (
        result.state === "authenticated" &&
        result.clinics.some((item) => item.id === clinic.id)
      ) {
        navigate({ clinicId: clinic.id, view: "verifications" });
      }
    });
  }

  async function joinClinic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (session.state !== "authenticated" || pending.current) return;
    const form = event.currentTarget;
    const token = String(new FormData(form).get("invitation") ?? "").trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      setError("Enter a valid invitation code.");
      return;
    }
    form.reset();
    await run(async () => {
      const result = await acceptInvitation(token);
      const updated = await loadSession();
      setSession(updated);
      setSelected(result.organizationId);
      setCreating(false);
      if (
        updated.state === "authenticated" &&
        updated.clinics.some((item) => item.id === result.organizationId)
      ) {
        navigate({ clinicId: result.organizationId, view: "verifications" });
      }
      setNotice("Invitation accepted.");
    });
  }

  function signOut() {
    void run(async () => {
      await logout();
      setSelected("");
      setCreating(false);
      navigate("auto", true);
      setEmail("");
      changeScreen("login");
      setSecurityOpen(false);
      setLinkReady(false);
      setSession({ state: "anonymous" });
    });
  }

  if (
    session.state === "loading" ||
    (session.state === "authenticated" &&
      route === "auto" &&
      session.clinics.length === 1)
  ) {
    return (
      <EntryFrame>
        <output>Checking your session…</output>
      </EntryFrame>
    );
  }
  if (session.state === "unavailable") {
    return (
      <EntryFrame>
        <div className="stack">
          <h2>Service unavailable</h2>
          <p>ClearCheck is temporarily unavailable. Please try again.</p>
          <button type="button" onClick={() => void refresh()}>
            Retry
          </button>
        </div>
      </EntryFrame>
    );
  }
  const feedback = (
    <>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {notice && <output>{notice}</output>}
    </>
  );
  if (session.state === "anonymous") {
    return (
      <EntryFrame>
        <div className="stack">
          <p className="eyebrow">ACCOUNT ACCESS</p>
          <h2>
            {screen === "login"
              ? "Sign in"
              : screen === "register"
                ? "Create your account"
                : "Verify your email"}
          </h2>
          {feedback}
          {googleEnabled && screen !== "verify" && (
            <>
              <button
                className="google-auth"
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    window.location.assign(await startGoogleSignIn());
                  })
                }
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 48 48"
                  aria-hidden="true"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.23 5.48-4.73 7.18l7.73 6C44.45 38.03 46.98 31.86 46.98 24.55z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59C10.05 27.14 9.78 25.59 9.78 24s.27-3.14.75-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24s.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6C30.03 37.65 27.25 38.5 24 38.5c-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.5 42.62 14.62 48 24 48z"
                  />
                </svg>
                Continue with Google
              </button>
              {reviewerMode !== true && (
                <div className="auth-divider">or use email</div>
              )}
            </>
          )}
          {reviewerMode === true ? (
            <p className="small">
              Use the Google account approved for this demo. Your own synthetic
              practice will be ready when you sign in.
            </p>
          ) : reviewerMode === null ? (
            <output>Loading sign-in options…</output>
          ) : (
            <>
              <form key={screen} className="stack" onSubmit={authenticate}>
                {screen !== "verify" && (
                  <label>
                    Email
                    <input
                      name="email"
                      type="email"
                      autoComplete="email"
                      defaultValue={email}
                      maxLength={254}
                      required
                    />
                  </label>
                )}
                {screen === "verify" && (
                  <label>
                    Registration code
                    <input
                      name="token"
                      autoComplete="one-time-code"
                      pattern="[A-Za-z0-9_-]{43}"
                      required
                    />
                  </label>
                )}
                {screen !== "register" && (
                  <label>
                    Password
                    <input
                      name="password"
                      type="password"
                      autoComplete={
                        screen === "login" ? "current-password" : "new-password"
                      }
                      minLength={12}
                      maxLength={128}
                      required
                    />
                  </label>
                )}
                <button type="submit" disabled={busy}>
                  {busy
                    ? "Working…"
                    : screen === "login"
                      ? "Sign in"
                      : screen === "register"
                        ? "Send verification code"
                        : "Complete registration"}
                </button>
              </form>
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() =>
                  changeScreen(screen === "login" ? "register" : "login")
                }
              >
                {screen === "login" ? "Create an account" : "Back to sign in"}
              </button>
              {screen === "login" && (
                <button
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => changeScreen("verify")}
                >
                  I have a registration code
                </button>
              )}
              <p className="small">
                Local demo: use a synthetic email ending in .invalid and retrieve
                the code from Mailpit at localhost:8025.
              </p>
            </>
          )}
        </div>
      </EntryFrame>
    );
  }

  if (securityOpen) {
    return (
      <AccountSecurity
        email={session.actor.email}
        googleEnabled={googleEnabled}
        linkReady={linkReady}
        onDismissLink={() => setLinkReady(false)}
        onClose={() => {
          setSecurityOpen(false);
          setLinkReady(false);
        }}
      />
    );
  }
  const activeClinic =
    typeof route === "object"
      ? session.clinics.find((item) => item.id === route.clinicId)
      : undefined;
  const clinic = session.clinics.find((item) => item.id === selected);
  if (activeClinic && typeof route === "object") {
    return (
      <>
        {feedback}
        <ClinicShell
          actor={session.actor}
          clinic={activeClinic}
          view={route.view}
          recordId={route.recordId ?? null}
          onNavigate={(view, recordId) =>
            navigate({
              clinicId: activeClinic.id,
              view,
              ...(recordId ? { recordId } : {}),
            })
          }
          clinics={session.clinics}
          reviewerMode={reviewerMode === true}
          busy={busy}
          onSwitch={(clinicId) => {
            if (session.clinics.some((item) => item.id === clinicId)) {
              navigate({ clinicId, view: "verifications" });
            }
          }}
          onManage={() => {
            setSelected(activeClinic.id);
            navigate("clinics");
          }}
          onSecurity={() => setSecurityOpen(true)}
          onRefresh={() => void refresh()}
          onLogout={signOut}
        />
      </>
    );
  }
  return (
    <EntryFrame>
      <div className="stack clinic-access">
        <div className="entry-heading">
          <p className="eyebrow">CLINIC ACCESS</p>
          <h2>Choose a clinic</h2>
          <p className="small">Signed in as {session.actor.email}</p>
        </div>
        {feedback}
        {session.clinics.length > 0 && (
          <div className="ds-field">
            <span>Clinic</span>
            <SelectField
              label="Clinic"
              value={selected}
              disabled={busy}
              onValueChange={setSelected}
              placeholder="Select a clinic"
              options={session.clinics.map((item) => ({
                value: item.id,
                label: `${item.name} (${item.role})`,
              }))}
            />
          </div>
        )}
        {clinic && (
          <div className="selection">
            <strong>{clinic.name}</strong>
            <span>
              NPI {clinic.npi} · {clinic.role}
            </span>
            <button
              className="directory-primary"
              type="button"
              onClick={() =>
                navigate({ clinicId: clinic.id, view: "verifications" })
              }
              disabled={busy}
            >
              Open workspace
            </button>
          </div>
        )}
        <form className="stack entry-invitation" onSubmit={joinClinic}>
          <h3>Have an invitation?</h3>
          <label>
            Invitation code
            <input
              name="invitation"
              autoComplete="one-time-code"
              pattern="[A-Za-z0-9_-]{43}"
              required
            />
          </label>
          <button className="secondary" type="submit" disabled={busy}>
            Join invited clinic
          </button>
        </form>
        {creating || session.clinics.length === 0 ? (
          <form className="stack" onSubmit={addClinic}>
            <label>
              Clinic name
              <input name="name" maxLength={120} required />
            </label>
            <label>
              Synthetic NPI
              <input
                name="npi"
                inputMode="numeric"
                pattern="[0-9]{10}"
                placeholder="1234567893"
                required
              />
            </label>
            <button type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create clinic"}
            </button>
          </form>
        ) : (
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => setCreating(true)}
          >
            Create another clinic
          </button>
        )}
        <div className="entry-account-actions">
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => setSecurityOpen(true)}
          >
            Account security
          </button>
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={signOut}
          >
            Sign out
          </button>
        </div>
      </div>
    </EntryFrame>
  );
}
