# Dependency release gate

The Release dependency audit workflow checks the lockfile's production package tree with npm audit and reports high/critical advisories. It fails closed if the registry or report is unavailable. The protected manual cloud publisher independently enforces the same gate before obtaining AWS credentials, so a green application test suite is not sufficient to publish.

Review reported affected ranges, select compatible patched releases, regenerate the lockfile with the pinned Node/npm versions, and rerun the full API, web, harness, container and cluster suites. Do not use npm audit fix --force blindly or ignore an advisory just because this is synthetic. Basic ECR OS scanning is a separate release gate. No cloud account credentials are involved in this audit.
