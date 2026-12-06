import type { ReactNode } from "react";
import { Brand } from "./brand";

export function EntryFrame({
  children,
  mode = "entry",
}: {
  children: ReactNode;
  mode?: "entry" | "account";
}) {
  return (
    <main className="entry" data-mode={mode}>
      <section className="intro" aria-label="ClearCheck introduction">
        <Brand />
        {mode === "account" ? (
          <div className="entry-message">
            <p className="eyebrow">ACCOUNT SECURITY</p>
            <h1>Manage your account access.</h1>
            <p className="intro-copy">
              Review your sign-in methods and active sessions in one place.
            </p>
          </div>
        ) : (
          <div className="entry-message">
            <p className="eyebrow">ELIGIBILITY WORKSPACE</p>
            <h1>Know coverage before the visit.</h1>
            <p className="intro-copy">
              Verify insurance, understand benefits and resolve coverage
              exceptions in one workspace for rehabilitation teams.
            </p>
          </div>
        )}
        <section className="entry-workflow" aria-label="Verification workflow">
          <div>
            <span className="workflow-index" aria-hidden="true">
              01
            </span>
            <div>
              <strong>Patient and policy</strong>
              <p>Keep the clinical context in one place.</p>
            </div>
          </div>
          <div>
            <span className="workflow-index" aria-hidden="true">
              02
            </span>
            <div>
              <strong>Verify eligibility</strong>
              <p>Track coverage and benefit checks.</p>
            </div>
          </div>
          <div>
            <span className="workflow-index" aria-hidden="true">
              03
            </span>
            <div>
              <strong>Resolve exceptions</strong>
              <p>Review results and preserve a clear history.</p>
            </div>
          </div>
        </section>
        <p className="environment">Synthetic demo · No real patient data</p>
      </section>
      <div className="entry-access">
        <section className="entry-panel" aria-label="Workspace">
          {children}
        </section>
        <p className="entry-access-note">ClearCheck · Eligibility operations</p>
      </div>
    </main>
  );
}
