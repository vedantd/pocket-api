import type { ReactNode } from "react";

export function EntryFrame({ children }: { children: ReactNode }) {
  return (
    <main className="entry">
      <section className="intro" aria-label="ClearCheck introduction">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            C
          </span>
          ClearCheck
        </div>
        <p className="eyebrow">CLINIC OPERATIONS</p>
        <h1>Know coverage before the visit.</h1>
        <p className="intro-copy">
          A focused workspace for outpatient rehabilitation teams to manage
          insurance eligibility, benefits and verification follow-up.
        </p>
        <p className="environment">Synthetic demo · No real patient data</p>
      </section>
      <section className="entry-panel" aria-label="Workspace">
        {children}
      </section>
    </main>
  );
}
