# API foundation

NestJS REST API. Run `npm ci` from the repository root using the committed workspace lockfile.

```sh
npm run build -w @clearcheck/api
npm run test -w @clearcheck/api
npm run start -w @clearcheck/api
```

- `GET /v1/health/live`: process liveness only; database readiness comes later.
- `/docs`: Swagger UI (disabled by default in production).
- Environment variables are read from the process; export them or use a local env-file launcher.

Do not submit actual patient data. CI validates installation, lint, formatting, type checking and HTTP tests. The API is a synthetic-data development foundation, not a production clinical service.
