# Deployment and operations

[README](../README.md) · [Architecture](architecture-guide.md) · [Data model](data-model.md) · [Kubernetes manifests](../infra/kubernetes)

## Deployment environments

| Environment | Status and boundary |
| --- | --- |
| Local npm + Compose | Persistent synthetic developer database; application processes managed by the local launcher |
| Disposable CI | Independent test databases and browser contexts; mock provider by default |
| Disposable kind cluster | Kubernetes base, local overlay, migration job, restricted queue exporter; smoke script deletes its own cluster |
| AWS target | Terraform and private deployment overlay implemented and statically validated; no provisioned resources or live rollout established |
| Clinical production | Out of scope; no authorization for PHI or production provider traffic |

## Kubernetes: implemented local topology

```mermaid
flowchart TB
    U["Developer · localhost:3000"] -->|"Port-forward"| WS["web ClusterIP"]
    subgraph K["Disposable kind namespace"]
        direction TB
        WS --> W["Web deployment · 2 base replicas"]
        W --> AS["api ClusterIP"]
        AS --> A["API deployment · 2 base replicas"]
        J["Migration job"] --> D[("Disposable PostgreSQL")]
        A -->|"API login"| D
        Q["Worker · 1 base replica"] -->|"Worker login"| D
        E["Queue exporter · private :9091"] -->|"Scaler login"| D
        A --> M["Mailpit"]
        Q --> P["Mock provider"]
    end
    classDef app fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef db fill:#fef3c7,stroke:#b45309,color:#78350f
    class W,A,Q,E app
    class D db
```

Replica counts are the base manifest values, not measurements of a running cluster. The local overlay supplies isolated dependencies; its database is disposable and not suitable for cloud persistence. The base requires environment-specific configuration. See [workloads](../infra/kubernetes/base/workloads.yaml), [services](../infra/kubernetes/base/services.yaml), [local smoke](../infra/kubernetes/local-smoke.sh) and [queue exporter](../infra/kubernetes/monitoring/queue-exporter.yaml).

API and web deployments declare rolling updates with zero unavailable replicas and one surge replica, non-root containers, dropped capabilities, disabled service-account token mounting and resource limits. API readiness depends on database availability; liveness is separate. A healthy pod alone does not establish that the worker is completing jobs.

### Reproduce the cluster smoke

On a Docker-capable machine with kind, kubectl, curl and openssl, stop any process occupying local port 3000 before running:

```sh
bash infra/kubernetes/local-smoke.sh
```

The script builds images, creates a randomly named disposable cluster and private kubeconfig, waits for a migration job, provisions restricted API, worker and scaler logins, deploys workloads, checks the web-to-API route, replaces one API pod and scrapes the private exporter. It checks the empty-queue metrics and removes its own cluster on exit. The base smoke does not establish zero downtime under traffic, worker scale-out correctness, AWS availability or recovery from database loss.

For a separate real KEDA exercise in the owned disposable cluster, install
Helm as well and run:

```sh
CLEARCHECK_TEST_KEDA=yes bash infra/kubernetes/local-smoke.sh
```

The [December 5 CI run](https://github.com/vedantd/pocket-api/actions/runs/47579441334)
observed a desired worker count of three from a baseline of one, drained
500 synthetic jobs with one claim each, and returned to one worker.
The test uses synthetic delays and test-specific scale-down settings;
this is not a production throughput benchmark or AWS scaling evidence.

## AWS target architecture — proposal, not deployment evidence

```mermaid
flowchart TB
    U["Authorized demo operator"] --> G["Private HTTPS access"]
    subgraph AWS["AWS private synthetic environment · target"]
        G --> W["EKS · web service"]
        W --> A["EKS · API service"]
        A --> D[("RDS PostgreSQL · TLS")]
        Q["EKS · mock-only worker"] --> D
        E["Restricted queue metrics"] --> D
        J["Controlled migration job"] --> D
        S["Managed secrets"] -.-> A
        S -.-> Q
        S -.-> J
        R["ECR · immutable image revisions"] -.-> W
        R -.-> A
        R -.-> Q
    end
    classDef target fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    class G,W,A,Q,E,J,S,R target
```

The proposal isolates ingress, database, migration and runtime access. No infrastructure is provisioned by these documentation changes. Verify the actual infrastructure definitions and approved cost envelope before deployment. Do not copy local Mailpit, local database credentials or local Stedi settings to the cloud. Synthetic-cloud worker configuration requires mock coverage only.

## Scaling model

Start with separate API and worker capacity decisions. API replicas respond to HTTP saturation; worker replicas respond to sustained ready-job age and throughput, not total historical check count. Delay/retry work and expired leases need separate interpretation. The exporter exposes aggregate queue metrics through a restricted role, not patient or tenant details. The opt-in KEDA policy is implemented and tested in kind. Production
alert thresholds and capacity assumptions still require measured baselines.

Illustrative connection budget, based on the base manifest settings (not measured usage):

| Workload | Replicas | Pool cap per replica | Maximum pooled connections |
| --- | ---: | ---: | ---: |
| API | 2 | 4 | 8 |
| Worker | 1 | 2 | 2 |
| Total | | | 10 |

Reserve additional headroom for readiness probes, migration, exporter, operations and rollout surge. Increasing replicas without increasing or reallocating the database budget can make performance worse. Bound provider concurrency independently; verify lease recovery and fair scheduling before scaling worker replicas.

## Operational runbook

Use these steps for isolated synthetic environments only. Confirm the cluster/context and namespace before any command. Do not expose cookies, raw clinical payloads or credentials in logs or artifacts.

| Symptom | Inspect | Response |
| --- | --- | --- |
| Web unavailable | Web rollout, service endpoints, same-origin API route | Restore the last known working compatible image/configuration |
| API not ready | Readiness endpoint, database connectivity, role assertions | Restore connectivity or correct restricted configuration; do not bypass RLS |
| Queue age increasing | Ready vs delayed jobs, processing count, expired leases, worker errors | Check worker availability and database/provider saturation before adding replicas |
| Uncertain external response | Verification state and sanitized failure code | Keep NEEDS_REVIEW; reconcile before a deliberate new check |
| Migration fails | Migration job status and sanitized migration category | Stop rollout; inspect applied ledger and pending SQL; never edit applied files |
| Suspected tenant leak | Access logs and synthetic restricted-role reproduction | Disable affected access, preserve sanitized evidence, investigate authorization and RLS before restoring |

### Read-only Kubernetes triage

Run only against the explicitly selected synthetic context; replace the placeholders with verified names.

```sh
kubectl --context <context> -n <namespace> get deploy,pods,svc
kubectl --context <context> -n <namespace> get events --sort-by=.lastTimestamp
kubectl --context <context> -n <namespace> rollout status deployment/api
kubectl --context <context> -n <namespace> logs deployment/worker --tail=100
```

The queue exporter is private. Inspect it from an authorized internal workload or a controlled local port-forward; never expose it publicly. A successful scrape with zero jobs is not evidence of processing throughput.

## Release and rollback checklist

1. Record exact commit, image digest, migration set and environment.
2. Validate required CI checks and isolated integration tests.
3. Confirm restricted runtime grants, approved secret sources, TLS and private access.
4. Apply compatible migrations separately; stop on failure.
5. Verify readiness, synthetic end-to-end check, queue progress and error rates.
6. Roll back the application image only if schema compatibility is confirmed. Do not reverse applied migrations by editing history.
7. Before a persistent deployment, establish a tested restore procedure, retention policy, ownership, incident escalation and budget alerts.

No clinical production SLO, uptime claim or recovery time is implied by these runbooks.
