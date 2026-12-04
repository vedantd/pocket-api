# API foundation

NestJS REST API. Run from root after regenerating and committing the workspace lockfile (`npm install --package-lock-only`), then `npm ci`.

```sh
npm run build -w @clearcheck/api
npm run test -w @clearcheck/api
npm run start -w @clearcheck/api
```

- `GET /v1/health/live`: process liveness only; database readiness comes later.
- `/docs`: Swagger UI (disabled by default in production).
- Environment variables are read from the process; export them or use a local env-file launcher.

Do not submit actual patient data. Dependency installation, runtime checks, lint and formatting remain pending until a network-enabled runner can validate the new dependencies.
