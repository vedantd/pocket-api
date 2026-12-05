# ClearCheck test harness

Independent black-box validation tooling for the real application. The harness
uses synthetic records, mock providers and disposable resources; it does not
change production application logic.

## Run the foundation and HTTP smoke checks

From the repository root using the Node version in `.nvmrc`:

```sh
npm --prefix tools/test-harness test
npm --prefix tools/test-harness run run -- --list
npm --prefix tools/test-harness run run -- --suite smoke
npm --prefix tools/test-harness run run -- --scenario CC-SMOKE-001
```

The smoke scenario expects a running local web/API stack at
http://127.0.0.1:3000, or an explicit loopback origin in HARNESS_WEB_ORIGIN.
It reads the liveness endpoint without mutating application data.

## Run disposable integration checks

Use a machine with a working Docker daemon. From the repository root:

```sh
npm ci
npm run build -w @clearcheck/api
npm --prefix tools/test-harness run test:integration
```

The integration scenarios own their database and API/worker resources.
They use restricted database roles, synthetic accounts and the mock provider.
Tests run serially at the scenario-file level; individual scenarios exercise
concurrency explicitly. Lease and recovery tests can take longer than ordinary
HTTP tests because they observe real expiry and retry backoff.

## Run the browser regression

The browser suite runs in the dedicated GitHub Actions **Harness quality /
browser** job. It builds the actual Next.js application against its owned
loopback API, installs the locked Playwright dependency and Chromium, and
uses independent browser contexts. It verifies registration, clinic creation,
verification result semantics, navigation, responsive layout and tenant denial.
Patient/policy/check fixtures are created through the actual HTTP proxy.

The browser test refuses execution outside an explicitly opted-in disposable
CI environment. Use the workflow rather than pointing it at an existing
development or production stack.

## Safety and CI

- Never use real patient data, provider credentials or a production database.
- Do not modify production application logic from this harness.
- Record discovered product defects separately.
- Do not emit credentials, provider payloads or authentication tokens.
- CI runs foundation, disposable PostgreSQL and Chromium jobs independently;
  application, harness and dependency changes trigger the workflow.
- The default profile never calls an external provider. Sandbox execution
  requires both `--suite sandbox --provider stedi-sandbox` and
  `HARNESS_ALLOW_STEDI_SANDBOX=yes`, outside CI. No live sandbox scenario is
  implemented yet; selection fails closed until one is explicitly added.
