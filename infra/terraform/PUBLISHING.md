# Manual ECR release

Use a pre-existing GitHub OIDC provider in the approved AWS account, and set github_oidc_provider_arn in the reviewed Terraform plan only when the publishing role is desired. The role has access only to push and scan the two demo ECR repositories. It cannot apply Terraform, administer EKS, access RDS, read secrets or delete images.

Before granting trust, create the GitHub environment aws-demo-publish, configure required reviewer protection and allow only main. The IAM subject is the exact environment in vedantd/pocket-api. Set environment variables DEMO_AWS_ACCOUNT_ID, DEMO_AWS_REGION, DEMO_REPOSITORY_PREFIX and DEMO_PUBLISH_ROLE_ARN to the reviewed values. Do not create AWS access-key secrets. Protect main and the release workflow from unreviewed changes. Verify the workflow is dispatched only on main by the approved operator.

The manual workflow first audits production npm dependencies and builds images without AWS credentials. It then exchanges OIDC for a short-lived role, verifies the target account, pushes unique immutable tags, waits for ECR basic scans and emits the two image digests only if both pass. A failed scan can leave a pushed candidate in ECR; never deploy it, and explicitly clean up the dedicated repository at teardown. The workflow assumes basic scanning; if the account uses enhanced scanning, review and adapt its gate rather than silently skipping it. The release never applies Kubernetes manifests or provisions resources.

Known initial dependency warnings from prior CI require remediation before a release can pass the audit gate. Do not bypass high/critical findings just to publish a demo. Review current audit output and update dependencies with tests.
