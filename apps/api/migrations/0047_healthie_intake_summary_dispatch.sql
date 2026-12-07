-- Only one summary per initial intake booking. No free-text payloads or files.
CREATE TABLE app.ehr_intake_summary_dispatches (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  verification_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  state text NOT NULL DEFAULT 'RESERVED'
    CHECK (state IN ('RESERVED','NEEDS_RECONCILIATION','CONFIRMED')),
  external_document_id text CHECK (external_document_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  confirmed_at timestamptz,
  PRIMARY KEY (organization_id,connection_id,patient_id),
  UNIQUE (organization_id,connection_id,verification_id),
  UNIQUE (organization_id,connection_id,external_document_id),
  FOREIGN KEY (organization_id,connection_id,patient_id)
    REFERENCES app.ehr_intake_booking_dispatches(organization_id,connection_id,patient_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,verification_id)
    REFERENCES app.verifications(organization_id,id) ON DELETE RESTRICT,
  CHECK ((state = 'CONFIRMED') = (external_document_id IS NOT NULL)),
  CHECK ((state = 'CONFIRMED') = (confirmed_at IS NOT NULL))
);
ALTER TABLE app.ehr_intake_summary_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_intake_summary_dispatches FORCE ROW LEVEL SECURITY;
CREATE POLICY intake_summary_dispatch_tenant_boundary
  ON app.ehr_intake_summary_dispatches TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_intake_summary_dispatches FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_intake_summary_dispatches TO clearcheck_api;
GRANT UPDATE (state,external_document_id,confirmed_at)
  ON app.ehr_intake_summary_dispatches TO clearcheck_api;
