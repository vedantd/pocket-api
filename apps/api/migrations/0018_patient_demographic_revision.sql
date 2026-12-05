ALTER TABLE app.patients ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
GRANT UPDATE (first_name,last_name,date_of_birth,revision) ON app.patients TO clearcheck_api;
