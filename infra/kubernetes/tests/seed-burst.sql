-- Disposable kind cluster fixtures only; never run against an external DB.
BEGIN;
DO $$
DECLARE
  actor uuid := gen_random_uuid();
  org uuid := gen_random_uuid();
  patient uuid;
  policy uuid;
  verification uuid;
  person jsonb := '{"firstName":"Synthetic","lastName":"Patient","dateOfBirth":"1990-01-01"}';
BEGIN
  IF current_database() <> 'clearcheck_demo' OR current_user <> 'clearcheck_local'
    OR EXISTS (SELECT 1 FROM app.verifications) THEN
    RAISE EXCEPTION 'Expected fresh disposable cluster database';
  END IF;
  INSERT INTO app.users (id,email,password_hash,email_verified_at)
    VALUES (actor,'cluster-burst@example.invalid','synthetic',now());
  INSERT INTO app.organizations (id,name,npi,created_by)
    VALUES (org,'Synthetic clinic','1234567893',actor);
  INSERT INTO app.clinic_locations (organization_id,id,name,is_default)
    VALUES (org,org,'Main location',true);
  FOR n IN 1..500 LOOP
    patient := gen_random_uuid();
    policy := gen_random_uuid();
    verification := gen_random_uuid();
    INSERT INTO app.patients (organization_id,id,first_name,last_name,date_of_birth)
      VALUES (org,patient,'Synthetic','Patient','1990-01-01');
    INSERT INTO app.insurance_policies
      (organization_id,id,patient_id,payer_id,payer_name,member_id,relationship,priority)
      VALUES (org,policy,patient,'MOCK','Mock payer','TEST-ACTIVE','self',1);
    INSERT INTO app.verifications
      (organization_id,id,patient_id,policy_id,location_id,requested_by,kind,priority,
       patient_revision,service_date,idempotency_key,request_hash)
      VALUES (org,verification,patient,policy,org,actor,'COVERAGE','NORMAL',1,
        '2026-12-05',gen_random_uuid(),decode(repeat('00',32),'hex'));
    INSERT INTO app.verification_inputs (organization_id,verification_id,schema_version,snapshot)
      VALUES (org,verification,1,jsonb_build_object(
        'clinic',jsonb_build_object('id',org,'name','Synthetic clinic','npi','1234567893'),
        'location',jsonb_build_object('id',org,'name','Main location'),
        'patient',person || jsonb_build_object('id',patient,'revision',1),
        'policy',jsonb_build_object('id',policy,'payerId','MOCK','payerName','Mock payer',
          'memberId','TEST-ACTIVE','groupNumber',NULL,'relationship','self','subscriber',person),
        'appointment',NULL,'serviceDate','2026-12-05','serviceType',NULL,'kind','COVERAGE'
      ));
  END LOOP;
END $$;
COMMIT;
