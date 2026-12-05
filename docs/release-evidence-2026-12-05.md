# Release evidence — December 5, 2026

This record distinguishes observed behavior from implementation intent. It is
an offline synthetic demo checkpoint, not clinical production certification.

## Exact candidate

All five checks below passed on PR #189 head
`25fa8eaa817538722b66f4813a1d224d651616e6`, merged to main as
`519f3db1634a508d3c09ff7259f6774e96ed7df0`. Do not attribute later changes
to this evidence without validating their own commit.

| Gate | Observed evidence | Run |
| --- | --- | --- |
| Quality | Static checks, builds, unit and API integration gates passed | [47579441327](https://github.com/vedantd/pocket-api/actions/runs/47579441327) |
| Harness | 18 disposable database scenarios and 4 browser scenarios passed; zero failures/skips | [47579441315](https://github.com/vedantd/pocket-api/actions/runs/47579441315) |
| Containers | API and web images passed the smoke gate | [47579441342](https://github.com/vedantd/pocket-api/actions/runs/47579441342) |
| Kubernetes | Restricted exporter smoke; real KEDA backlog scaling and drain | [47579441334](https://github.com/vedantd/pocket-api/actions/runs/47579441334) |
| Dependency audit | Zero reported vulnerabilities (all severities) in the audited dependency tree at run time | [47579441323](https://github.com/vedantd/pocket-api/actions/runs/47579441323) |

The database harness and browser suite counts are scenario counts, not code
coverage percentages. An npm audit is not a complete supply-chain or image
security assessment.

## Scaling evidence

The isolated cluster run reported:

- 22:56:22 UTC — restricted queue exporter smoke passed.
- 22:57:16 UTC — KEDA observed desired replicas: 3.
- 22:58:31 UTC — 500 synthetic jobs drained with one claim each.
- 23:00:17 UTC — KEDA returned to one worker.

These are observed log milestones, not a throughput SLO or a claim of
exactly-once external effects. Desired replicas are not a measured count of
simultaneously ready pods. The run uses synthetic work and test-specific
scale-down configuration. AWS behavior is not established.

## Infrastructure checks

Terraform validation [47578498152](https://github.com/vedantd/pocket-api/actions/runs/47578498152)
and private cloud manifest rendering [47578730937](https://github.com/vedantd/pocket-api/actions/runs/47578730937)
passed on their respective infrastructure PR candidates. They do not establish
an applied plan, running cloud service, or approved cloud spend.

## Remaining gates

| Gate | Status |
| --- | --- |
| Healthie authenticated organization connectivity | Earlier identity probe passed; clinical fixture read and import preflight not verified |
| Stedi authenticated coverage | Published undated fixture accepted earlier; intended dated coverage not verified |
| Combined live provider workflow | Offline adapter lifecycle tested; real provider chain not certified |
| Cloud publishing, ECR image scan, provision and rollout | Not executed; operator-approved account, budget and environment required |
| Real clinical data / production compliance | Out of scope |

See [approved fixture instructions](healthie-approved-fixture.md),
[Stedi date evidence](stedi-coverage-date-evidence.md), and
[deployment operations](deployment-operations.md). Never publish secrets or
real patient data. A held or ambiguous clinical result is not evidence of
active coverage.

## Local acceptance and developer launcher follow-up

PR #232 head `78782704f45498be4f84992cb98239bc6f3c84d7` was merged as
`0a0430ef1242b9a6c00f09fe6c6e5ceb1fe190c3` after all five CI gates
passed, including [18 database and four browser scenarios](https://github.com/vedantd/pocket-api/actions/runs/47582295951).
The operator's independent local acceptance report found no confirmed P0/P1
mock-path defects and recorded 159 API tests and eight local environment
regressions passing. The local stack was started before a style-only commit;
CI tested the final PR head. Some clinical actions were exercised through the
API rather than the browser. Role-matrix UI, CSV download, audit history and
appointment mutation acceptance remain incomplete. Authenticated provider
acceptance and AWS deployment remain unverified. No private fixture identifiers
or local screenshots are published in this record.
