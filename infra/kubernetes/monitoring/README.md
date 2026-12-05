# Private queue metrics

Optional monitoring workload, stacked on the queue telemetry migration. Build the same API image as the other processes. Provision a separate login in clearcheck_scaler only; supply scaler-db/url with the appropriate verified TLS connection string for cloud. The exporter checks role separation at startup and uses one database connection. Do not expose this Service through public ingress. Restrict access to Prometheus and database egress with network policy before cloud deployment.

Prometheus can scrape queue-exporter:9091/metrics every 15 seconds within the same namespace (use the fully qualified service name across namespaces). Scrape failures return HTTP 503, not fake zero values. Alert on up == 0 separately. KEDA remains independently connected to the aggregate SQL function.

Useful queries for Grafana:

- clearcheck_queue_ready_jobs
- clearcheck_queue_processing_jobs
- clearcheck_queue_oldest_ready_seconds
- clearcheck_queue_expired_leases

Set queue age and lease alerts only after establishing baseline workloads. Do not attach patient, payer, clinic or verification IDs to metrics. A TCP readiness probe confirms the server is listening, not that database telemetry is healthy; the Prometheus scrape reports the latter. One replica prevents routine duplicate global gauges. Monitoring installation, dashboard and cluster validation are subsequent work.
