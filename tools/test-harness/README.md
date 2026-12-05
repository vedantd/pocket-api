# ClearCheck test harness

Independent black-box validation tooling. The application under test remains
unchanged. This package is intentionally standalone for now, with no additional
dependencies or root lockfile changes.

## Foundation slice

From the repository root:

```sh
npm --prefix tools/test-harness test
npm --prefix tools/test-harness run run -- --list
npm --prefix tools/test-harness run run -- --suite smoke
npm --prefix tools/test-harness run run -- --scenario CC-SMOKE-001
```

The first scenario expects a locally running web/API stack at
http://127.0.0.1:3000, or an explicit loopback origin in HARNESS_WEB_ORIGIN.
It only reads the liveness endpoint and does not alter application data.

The default profile never calls an external provider. Sandbox execution will
require both `--suite sandbox --provider stedi-sandbox` and
`HARNESS_ALLOW_STEDI_SANDBOX=yes`, outside CI. No sandbox scenario exists yet;
these flags currently fail closed at scenario selection.

## Subsequent slices

1. Disposable environment ownership, migration and cleanup.
2. Synthetic fixtures and authenticated API client.
3. Database and audit assertions.
4. Playwright browser tests with independent contexts.
5. Concurrency and fault injection.
6. Explicit local Stedi adapter contract suite.
7. Sanitized reporting and isolated CI.

Never use real patient data. Do not modify production application logic from
this harness. Record discovered product defects separately. No credentials,
provider payloads, or authentication tokens may appear in reports.
