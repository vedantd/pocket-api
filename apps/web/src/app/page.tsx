export default function Home() {
  return (
    <main className="entry">
      <section className="intro" aria-labelledby="intro-title">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            C
          </span>
          ClearCheck
        </div>
        <p className="eyebrow">CLINIC OPERATIONS</p>
        <h1 id="intro-title">Know coverage before the visit.</h1>
        <p className="intro-copy">
          A focused workspace for outpatient rehabilitation teams to manage
          insurance eligibility, benefits and verification follow-up.
        </p>
        <p className="environment">Synthetic demo · No real patient data</p>
      </section>
      <section className="entry-panel" aria-labelledby="panel-title">
        <p className="eyebrow">WORKSPACE</p>
        <h2 id="panel-title">Welcome to ClearCheck</h2>
        <p>
          The clinic dashboard is being connected to the existing verification
          API. Account access and clinic selection are the next integration.
        </p>
        <div className="feature-list">
          <div>
            <strong>Eligibility</strong>
            <span>Coverage and benefits verification</span>
          </div>
          <div>
            <strong>Worklist</strong>
            <span>Track requests and exceptions</span>
          </div>
          <div>
            <strong>Audit history</strong>
            <span>Trace actions and exports</span>
          </div>
        </div>
      </section>
    </main>
  );
}
