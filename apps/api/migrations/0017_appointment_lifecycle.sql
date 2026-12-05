ALTER TABLE app.appointments ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
GRANT UPDATE (scheduled_at,time_zone,service_date,policy_id,status,revision)
  ON app.appointments TO clearcheck_api;
