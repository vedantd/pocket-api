# Verification burst evidence

The Verification burst benchmark workflow runs 500 synthetic jobs against independent disposable environments at 1, 2, 4 and 8 worker processes. It records submission p95, submission wall time, drain time, observed throughput and outcome counts as individual job summaries and JSON artifacts. No raw identity or insurance records are uploaded.

This is a concurrency correctness check with descriptive performance measurements, not a controlled experiment: runner hardware may vary across the matrix. Do not infer a precise scaling factor from one sample. For a fair comparative benchmark run repeated trials sequentially on the same dedicated machine with identical resources and connection budgets.

The fixture uses the actual API and worker processes with mock provider responses. External payer latency, production traffic, provider quotas, scheduling fairness across hundreds of clinics, and Kubernetes autoscaling behavior are not simulated by this matrix. A subsequent cluster test must measure actual Kubernetes replicas, queue depth and database connections during scaling.

The default 40-job harness remains unchanged. The larger workflow runs only on its own relevant source changes or a manual dispatch, so UI-only PRs do not pay its extra CI cost.
