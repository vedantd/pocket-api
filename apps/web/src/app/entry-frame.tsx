import type { ReactNode } from "react";

export function EntryFrame({ children }: { children: ReactNode }) {
  return (
    <main className="entry">
      <section className="intro" aria-label="ClearCheck introduction">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3 21 7v5c0 5-4 8-9 10-5-2-9-5-9-10V7z" />
              <path d="m8 12 3 3 5-6" />
            </svg>
          </span>
          ClearCheck
        </div>
        <p className="eyebrow">ELIGIBILITY WORKSPACE</p>
        <h1>Know coverage before the visit.</h1>
        <p className="intro-copy">
          One focused workspace for rehabilitation teams to verify insurance,
          understand benefits and resolve coverage exceptions.
        </p>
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
      <section className="entry-panel" aria-label="Workspace">
        {children}
      </section>
    </main>
  );
}
