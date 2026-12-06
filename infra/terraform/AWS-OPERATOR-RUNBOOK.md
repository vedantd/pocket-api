# Operator-only AWS demo release

Synthetic data only. The operator owns the account, spend and all mutation
decisions. No step in the offline preflight provisions anything.

## Before provisioning

Review the dedicated Terraform root in environments/demo. Select the actual
account, region, operator role, current trusted IPv4 /32, demo name and
cost envelope. Obtain a current AWS cost estimate for EKS, two nodes, NAT,
RDS, ECR, logging, backups and data transfer; budget alarms are not hard caps.
Use encrypted state and a reviewed provider lock file. Review a saved plan,
including deletes/replacements, before explicit apply. Do not use auto-approve.
Never use a shared production account or real patient data.

## After approved infrastructure creation

Set these nonsecret identifiers in the operator shell, using the actual
reviewed outputs and kubeconfig context (not the example values):

```sh
export DEMO_AWS_ACCOUNT_ID='<approved account>'
export DEMO_AWS_REGION='<approved region>'
export DEMO_NAME=clearcheck-demo
export DEMO_OPERATOR_CIDR='<approved IPv4 /32>'
export DEMO_KUBE_CONTEXT='<explicit EKS context>'
bash infra/terraform/verify-aws-target.sh
```

The read-only preflight checks AWS caller account, EKS state and endpoint
access, kubeconfig endpoint and trusted CA, VPC CNI policy configuration,
private encrypted RDS in the same VPC, immutable scanned ECR repositories
and authenticated Kubernetes API readiness. It is not authorization to
deploy or evidence that network policies are effectively enforced.
It refuses proxy-based or insecure kubeconfig contexts. Its test suite
uses stubs and no credentials; real cloud behavior remains unverified.

## Release sequence (operator-approved mutations only)

1. Configure the protected GitHub environment and OIDC role as described
   in PUBLISHING.md. Dispatch publishing only on the reviewed main commit.
   Inspect successful scans and download the approved digest manifest.
2. Render the immutable API and web image digests with
   infra/kubernetes/render-aws-release.sh. Confirm both belong to the
   reviewed account, region and repository; do not apply placeholders.
3. Create only the dedicated clearcheck-demo namespace. Apply
   infra/kubernetes/overlays/aws-demo/network.yaml to that namespace
   before creating jobs or workloads. Verify CNI enforcement with
   controlled synthetic allow/deny probes; do not infer enforcement
   from policy objects or a successful API startup.
4. Mount the reviewed RDS CA bundle. Prepare the migration credential
   through an approved secret mechanism; never print database URLs or
   pass secrets on command lines. Apply the rendered migrate.yaml only
   after reviewing schema changes. Wait for actual Job completion;
   a failed migration stops the release. An existing Job with the same
   name must be inspected and deliberately replaced for a new release,
   never silently reused as fresh evidence.
5. Provision distinct restricted API, worker, scaler and maintenance
   logins using the migration owner and the [restricted bootstrap](DB-BOOTSTRAP.md).
   The bootstrap needs a trusted execution environment with private VPC
   connectivity; the Terraform root does not create such a host. Establish
   that path explicitly before provisioning. Validate memberships and privileges,
   verified TLS to the actual RDS endpoint and connection capacity.
   Create distinct namespaced secrets and remove migration-db when done.
   Keep identity retention suspended and KEDA disabled until separately
   validated in the cloud; do not copy sandbox provider credentials.
6. Apply rendered workloads, wait for all five deployments (api, web,
   worker, mailpit, queue-exporter), then inspect readiness and rollout
   status. Run the read-only rollout verifier below. Worker rollout alone is
   not processing evidence.
7. Use loopback-only port-forward and a trusted local HTTPS reverse
   proxy at the configured origin. Run the synthetic mock UI flow:
   onboarding, patient/policy, appointment, queued coverage, terminal
   evidence, review and tenant denial. Verify queue metrics and that
   unexpected internet egress is blocked.
8. Record account/region, candidate commit, image digests, migration
   ledger, sanitized test evidence and unresolved limitations. For
   rollback, verify schema compatibility before restoring prior images.
   Do not reverse applied migrations by editing migration history.

The AWS overlay deliberately uses mock coverage only. Provider sandbox
acceptance is separate and local. A working AWS demo is not proof of
clinical production readiness or HIPAA compliance.

## Teardown

Stop the workload and remove any Kubernetes-created cloud resources.
Review the dedicated ECR repository contents and destroy plan before
explicit deletion. Confirm residual NAT, addresses, disks, RDS backups,
secrets and log groups. Do not destroy unrelated infrastructure.

## Read-only rollout evidence

After the approved rollout, set the two reviewed immutable ECR image
references in DEMO_API_IMAGE and DEMO_WEB_IMAGE, alongside the target
variables above. Run:

```sh
bash infra/terraform/verify-aws-rollout.sh
```

This repeats the AWS target preflight and verifies the five expected
Deployments have observed their current generation and every desired
replica is updated, ready and available, with no surge replicas remaining.
It checks the declared images, not the runtime image IDs (multi-platform
manifest digests can differ from platform digests). The suspended retention
CronJob must still use the same API digest. Services must be ClusterIP and
no Ingress may be present. This is a point-in-time observation, not a
continuous monitor, proof of workload identity, or functional UI evidence.
Use a fresh run after any change. No mutations are performed.
