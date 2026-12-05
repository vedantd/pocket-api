import type { ReactNode } from "react";
import { Brand } from "./brand";

export function EntryFrame({ children }: { children: ReactNode }) {
  return (
    <main className="entry">
      <section className="intro" aria-label="ClearCheck introduction">
        <Brand />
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
