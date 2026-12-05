# First-time restricted runtime database bootstrap

Run only from a trusted operator environment with private VPC connectivity,
after the reviewed migration job completes. The RDS master owner URL
must be stored in a private file outside the checkout (0600), with the
actual RDS endpoint, clearcheck_owner, clearcheck_demo and exactly
sslmode=verify-full. Use the reviewed RDS CA bundle. Do not pass secret
values as command arguments, print them or put them in GitHub logs.

Set DEMO_RDS_HOST to the actual approved RDS endpoint obtained from the
reviewed Terraform output, and explicitly authorize the one-time operation:

```sh
CLEARCHECK_APPROVE_DB_BOOTSTRAP=yes node infra/terraform/bootstrap-database.mjs \
  /private/owner.url /private/global-bundle.pem /private/new-runtime-urls
```

The output directory must not exist. Four 0600 URL files are created
before the transaction commits; the role creation uses precomputed
SCRAM-SHA-256 verifiers rather than plaintext SQL passwords. Do not
enable SQL statement capture for this operation; verifiers are sensitive
too. Existing logins are refused rather than rotated or modified.
An uncertain commit must be reconciled by the operator before retrying.
Keep the output outside the repository in encrypted private storage.

The dedicated roles have connection limits 16 API, 24 worker, 5 scaler,
and 2 maintenance. They are initial defensive ceilings, not a measured
RDS capacity budget. The rollout must still account for migration,
exporter, terminating pods and RDS reserved connections.

After creation, validate each actual TLS login, inherited grants and
application startup checks. Load the four URL files into the matching
namespaced secrets api-db, worker-db, scaler-db, maintenance-db (key
url), via an approved secure mechanism, and remove migration-db after
use. Do not use the bootstrap as a password rotation mechanism.
The maintenance job stays suspended; KEDA remains opt-in.

CI exercises role creation, actual SCRAM authentication, direct and
cross-role membership, connection limits, and refusal of replay on
a disposable PostgreSQL 16 database. It does not prove RDS permissions,
private connectivity, RDS CA validation or live AWS deployment.
