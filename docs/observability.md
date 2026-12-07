# Observability and operational debugging

[README](../README.md) · [Architecture](architecture-guide.md) · [Deployment and operations](deployment-operations.md) · [Testing and release](testing-release.md)

The operational goal is to distinguish a responsive process from a progressing clinical workflow. A healthy HTTP endpoint is not sufficient evidence of a healthy queue. The current implementation provides private aggregate queue metrics, API health endpoints, tenant-scoped audit history and persisted verification state; it does not claim a deployed monitoring stack, distributed tracing, production alerting or clinical SLOs.

## Signal paths

```mermaid
flowchart LR
    C["Clinic staff"] --> W["Workspace<br/>Verification detail and audit"]
    W --> A["NestJS API"]
    A -->|"Readiness probe"| D[("PostgreSQL")]
    Q["Verification worker"] -->|"Claim and finalize"| D
    D -->|"Restricted aggregate function"| E["Queue exporter<br/>:9091 /metrics"]
    E -->|"Private scrape"| K["KEDA · optional"]
    K -.->|"Worker replica decision"| Q
    O["Operator"] -->|"Health and rollout checks"| A
    O -->|"Authorized private scrape"| E
    classDef app fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef data fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef ops fill:#dcfce7,stroke:#15803d,color:#14532d
    class W,A,Q app
    class D data
    class O,E,K ops
```

| Surface | Implementation | Interpretation |
| --- | --- | --- |
| API liveness | [Health controller](../apps/api/src/health/health.controller.ts) | Process responds; no database claim |
| API readiness | [Readiness probe](../apps/api/src/database/readiness-probe.ts) | Database readiness; failure returns 503 |
| Queue exporter | [Exporter implementation](../apps/api/src/ops/queue-metrics.ts) | Fresh aggregate queue gauges; failure returns 503 |
| Worklist and evidence | [Verification module](../apps/api/src/verifications) | Individual execution and coverage state, with tenant authorization |
| Audit history | [Audit module](../apps/api/src/audit) | Tenant-scoped application action history, not a substitute for security telemetry |
| Runtime infrastructure | [Kubernetes base](../infra/kubernetes/base) · [Exporter service](../infra/kubernetes/monitoring/queue-exporter.yaml) | Health probes, private service and rollout configuration |

## Metrics contract

The exporter serves Prometheus text format at `GET /metrics`. It validates each returned gauge; overlapping scrapes share one in-flight query. A database failure, invalid row or malformed gauge yields HTTP 503. No patient or organization labels are exposed. Its dedicated pool has a maximum of one connection, with bounded connection and query timeouts.

| Gauge | Meaning | What to investigate |
| --- | --- | --- |
| `clearcheck_queue_ready_jobs` | Runnable verification jobs | Intake rate vs worker capacity |
| `clearcheck_queue_delayed_jobs` | Jobs awaiting retry backoff | Retry scheduling and upstream availability |
| `clearcheck_queue_processing_jobs` | Currently leased verification jobs | Worker availability and processing duration |
| `clearcheck_queue_expired_leases` | Processing jobs with expired leases | Worker interruption, recovery or dispatch ambiguity |
| `clearcheck_queue_oldest_ready_seconds` | Age of the oldest runnable verification | Sustained delay, even if backlog is small |

The scaler role reads only the aggregate function `app.verification_queue_metrics()`. Startup checks reject privileged roles and direct clinical-table grants. The exporter service is ClusterIP, not a public endpoint. Do not expose it through public ingress or use the API or worker database credential for scraping.

## Failure triage

```mermaid
flowchart TD
    A["Verification backlog or incident"] --> B{"API ready?"}
    B -->|No| C["Inspect database connectivity and readiness"]
    B -->|Yes| D{"Metrics scrape succeeds?"}
    D -->|No| E["Inspect exporter and restricted DB role"]
    D -->|Yes| F{"Expired leases or stale jobs?"}
    F -->|Yes| G["Inspect worker lifecycle and dispatch state"]
    F -->|No| H{"Ready count / age rising?"}
    H -->|Yes| I["Check saturation, pool budget and provider latency"]
    H -->|No| J["Inspect individual tenant-scoped result"]
    G --> K["Preserve uncertain results; never blindly resend"]
    I --> L["Adjust worker capacity only after diagnosis"]
    classDef warn fill:#fef3c7,stroke:#b45309,color:#78350f
    class C,E,G,I,K warn
```

- API not ready: check database access before changing probes or permissions.
- Ready age rises while workers are running: evaluate database and provider capacity before adding replicas.
- Expired leases: distinguish pre-dispatch recovery from an uncertain provider outcome; review rather than automatically repeating an ambiguous request.
- An individual verification can require review even when system-wide health is normal. A provider timeout is not evidence of inactive insurance.

Use the [deployment runbook](deployment-operations.md#operational-runbook) for controlled cluster inspection. Never log credentials, raw provider payloads, cookies or clinical identifiers.

## Reproducible evidence

The disposable Kubernetes smoke runs the actual exporter and verifies the private scrape. The [December 5 KEDA checkpoint](https://github.com/vedantd/pocket-api/actions/runs/47579441334) exercised a synthetic backlog of 500 jobs, observed desired replicas increase from one to three, drained the jobs with one claim each and returned to one worker. The [release record](release-evidence-2026-12-05.md) documents exact candidate identity and limitations.

```sh
bash infra/kubernetes/local-smoke.sh
CLEARCHECK_TEST_KEDA=yes bash infra/kubernetes/local-smoke.sh
```

Run on a Docker-capable machine with kind, kubectl, curl and openssl; the optional KEDA exercise also needs Helm. The script owns a disposable cluster. Do not run while the local application occupies port 3000.

## Next instrumentation steps

For a production design review, the next additions would be structured correlation across HTTP requests and worker jobs, latency/error histograms, a managed metrics backend with dashboards, and sustained-age and lease-expiry alerts based on measured baselines. Define retention, redaction and access policy before enabling richer telemetry. These are proposals, not implemented or deployed capabilities.
