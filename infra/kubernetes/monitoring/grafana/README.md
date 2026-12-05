# Queue operations dashboard

Import queue-dashboard.json into an existing operator-only Grafana instance and select its Prometheus datasource. Configure the scrape job and rule file from ../prometheus; validate rules with promtool check rules before loading. The scrape target assumes clearcheck-demo; substitute clearcheck-local only in a disposable cluster. Use the monitoring namespace and label app.kubernetes.io/name=prometheus to satisfy the AWS network policy.

The dashboard shows queue pressure, in-flight work, oldest ready age, delayed retries, expired leases, exporter health and available worker replicas. Worker replica data requires kube-state-metrics. Queue gauges are global, not per clinic. Never expose Grafana or Prometheus publicly or add patient/payer/clinic IDs as labels. Missing metrics must remain visibly missing. Do not fill scrape failures with zero.

The alert thresholds are initial synthetic demo thresholds, not customer SLAs. Install pinned, reviewed releases of Prometheus, Grafana and kube-state-metrics, set private credentials, and access via port-forward. A real scrape/dashboard render must be validated before claiming cloud monitoring works.
