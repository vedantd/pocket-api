# Container runtime contract

Build from the root with Docker:

```sh
docker build -f apps/api/Dockerfile -t clearcheck-api:local .
docker build -f apps/web/Dockerfile -t clearcheck-web:local .
```

One API image contains the API, worker and database commands so all release artifacts use the same compiled revision. Run with these explicit command overrides:

| Process | Command |
| --- | --- |
| API | node apps/api/dist/main.js |
| Worker | node apps/api/dist/worker/main.js |
| Migration | node apps/api/dist/database/migrate.js |
| Maintenance | node apps/api/dist/database/prune-identity.js |

The web image embeds an internal API rewrite during build. Use the stable DNS name `api` in each environment's namespace. For another service name, build with `--build-arg API_INTERNAL_ORIGIN=http://service:3001`. This is not a public URL or credential.

Images run as the non-root node user and start Node directly so Kubernetes SIGTERM reaches the process. Runtime layers contain production dependencies only. Node base version matches .nvmrc; immutable base digest pinning, SBOM and vulnerability gates are required before publishing a cloud release. Never pass secrets as build args.

The API image defaults to production configuration. The worker intentionally still rejects production and Stedi still requires a local database; do not bypass those constraints to deploy externally. A separate synthetic cloud runtime change is required. CI deliberately overrides the API to development for an isolated container-only smoke test without a database. No real patient data, keys, or publicly exposed demo infrastructure.

The existing Docker Compose local workflow is unchanged. This PR is not an EKS deployment.
