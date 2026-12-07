-- One explicitly approved first appointment per synthetic intake.
-- An uncertain booking is never made dispatchable again.
CREATE TABLE app.ehr_intake_booking_dispatches (
  organization_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  operation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  appointment_revision integer NOT NULL CHECK (appointment_revision > 0),
  external_type_id text NOT NULL CHECK (external_type_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  scheduled_at timestamptz NOT NULL CHECK (isfinite(scheduled_at)),
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 180),
  state text NOT NULL DEFAULT 'RESERVED'
    CHECK (state IN ('RESERVED','NEEDS_RECONCILIATION','CONFIRMED')),
  external_appointment_id text CHECK (external_appointment_id ~ '^[A-Za-z0-9.-]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  confirmed_at timestamptz,
  PRIMARY KEY (organization_id,connection_id,patient_id),
  UNIQUE (organization_id,operation_id),
  UNIQUE (organization_id,connection_id,appointment_id),
  FOREIGN KEY (organization_id,connection_id,patient_id)
    REFERENCES app.ehr_intake_policy_dispatches(organization_id,connection_id,patient_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,appointment_id)
    REFERENCES app.appointments(organization_id,id) ON DELETE RESTRICT,
  CHECK ((state = 'CONFIRMED') = (external_appointment_id IS NOT NULL)),
  CHECK ((state = 'CONFIRMED') = (confirmed_at IS NOT NULL))
);
ALTER TABLE app.ehr_intake_booking_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ehr_intake_booking_dispatches FORCE ROW LEVEL SECURITY;
CREATE POLICY intake_booking_dispatch_tenant_boundary
  ON app.ehr_intake_booking_dispatches TO clearcheck_api
  USING (organization_id = app.current_organization_id())
  WITH CHECK (organization_id = app.current_organization_id());
REVOKE ALL ON app.ehr_intake_booking_dispatches FROM PUBLIC;
GRANT SELECT, INSERT ON app.ehr_intake_booking_dispatches TO clearcheck_api;
GRANT UPDATE (state,external_appointment_id,confirmed_at)
  ON app.ehr_intake_booking_dispatches TO clearcheck_api;
