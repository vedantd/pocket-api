# Data model and consistency

[README](../README.md) · [Architecture guide](architecture-guide.md) · [API contract](backend-integration.md)

The diagram is a logical ER model based on the application's SQL queries and domain contracts, not an exhaustive generated database catalog. The [SQL migrations](../apps/api/migrations) are the authority for physical keys, constraints, indexes and policies. Identity, invitation, rate-limit and maintenance tables are intentionally omitted.

## Clinic domain

```mermaid
erDiagram
    USERS ||--o{ ORGANIZATION_MEMBERSHIPS : joins
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERSHIPS : grants
    ORGANIZATIONS ||--o{ CLINIC_LOCATIONS : operates
    ORGANIZATIONS ||--o{ PATIENTS : owns
    PATIENTS ||--o{ INSURANCE_POLICIES : holds
    PATIENTS ||--o{ APPOINTMENTS : attends
    INSURANCE_POLICIES ||--o{ APPOINTMENTS : selected_for
    PATIENTS ||--o{ VERIFICATIONS : subject_of
    INSURANCE_POLICIES ||--o{ VERIFICATIONS : evaluates
    APPOINTMENTS o|--o{ VERIFICATIONS : contextualizes
    CLINIC_LOCATIONS ||--o{ VERIFICATIONS : assigned_to
    VERIFICATIONS o|--o{ VERIFICATIONS : parent_of
    VERIFICATIONS ||--|| VERIFICATION_INPUTS : captures
    VERIFICATIONS ||--o| VERIFICATION_COVERAGE_EVIDENCE : yields
    VERIFICATIONS ||--o{ VERIFICATION_BENEFIT_ITEMS : yields
    ORGANIZATIONS ||--o{ AUDIT_EVENTS : records
```

A user is an identity; membership grants a role in a particular organization. Clinical entities are organization-scoped. The verification record supports both appointment-based and ad hoc checks. The optional parent relationship connects a new check to a terminal prior result. Inputs and evidence are separated from the mutable worklist projection.

| Entity | Key concepts |
| --- | --- |
| Organization membership | User, organization, role; authorization is rechecked within tenant transactions |
| Patient | Current demographics and revision |
| Insurance policy | Patient, payer, member identity, relationship, priority, enabled state |
| Appointment | Patient, policy, scheduled service, revision and status |
| Verification | Tenant, patient, policy, optional appointment, location, kind, idempotency key, execution and coverage states |
| Verification input | Versioned immutable snapshot of the context when the check was submitted |
| Evidence and benefit items | Normalized provider result and separately typed cost/visit metrics |
| Audit event | Actor, organization, resource and action; no free-text clinical metadata |

## Idempotency and revision history

```mermaid
flowchart TD
    A["Submit request"] --> B["Authorize + lock membership"]
    B --> C["Advisory lock on tenant and idempotency key"]
    C --> D{"Existing key?"}
    D -->|Yes| E{"Canonical request hash matches?"}
    E -->|Yes| F["Return existing check"]
    E -->|No| G["409 Conflict"]
    D -->|No| H["Lock and read appointment, policy, patient"]
    H --> I["Insert verification + snapshot + audit"]
    I --> J["Commit once; return 202"]
    classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d
    classDef fail fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
    class F,J ok
    class G fail
```

The [submission implementation](../apps/api/src/verifications/verifications.service.ts) serializes identical tenant/key pairs before reading mutable records. Canonical request hashes distinguish matching retries from accidental key reuse. The insert uses conflict handling; a separate in-flight conflict is not a successful replay. The verification, its snapshot and audit event commit in one transaction. No provider request occurs inside it.

Corrections to the directory do not retroactively change a snapshot. Current patient revision and captured revision can differ; display that difference rather than rewriting history. A new check requires a new key and can reference a compatible terminal parent.

## EHR identities

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ EHR_CONNECTIONS : configures
    EHR_CONNECTIONS ||--o{ EHR_RESOURCE_LINKS : identifies
    PATIENTS o|--o{ EHR_RESOURCE_LINKS : maps
    INSURANCE_POLICIES o|--o{ EHR_RESOURCE_LINKS : maps
    APPOINTMENTS o|--o{ EHR_RESOURCE_LINKS : maps
```

Each resource link maps an external identifier and resource type within a tenant connection to a local resource of the corresponding type. The diagram does not depict all exclusive-or constraints. The [normalized importer](../apps/api/src/ehr/import-normalized-visit.ts) accepts synthetic connections and mock payer coverage; it serializes imports per connection, reuses compatible existing links and rejects conflicts instead of silently overwriting clinical data. This is not a live reconciliation or bidirectional sync contract.

## Schema change policy

The [migration runner](../apps/api/src/database/migrate.ts) takes a dedicated advisory lock, validates migration names/order and stored SHA-256 checksums, then commits each pending migration with its ledger entry. A failed migration stops the run; previously committed migrations remain applied. Never edit an applied migration, grant schema ownership to runtime accounts or point integration tests at a shared database.

For schema evolution, prefer additive changes that old and new application versions can tolerate. Backfill and validate before removing compatibility paths. A rollback of an image does not roll back a schema. Plan and test recovery on disposable data before changing a persistent environment.
