# ClearCheck

An independent, synthetic-data insurance eligibility verification SaaS demo for outpatient rehabilitation clinics. Do not use real patient information; this is not a HIPAA-compliance claim.

## Workspace

- `apps/api` — future NestJS API and worker modules.
- `apps/web` — future Next.js clinic dashboard.

The bootstrap intentionally contains no application or business logic.

## Development

Use Node.js 22 (see `.nvmrc`) and npm 10. From the repository root:

```sh
npm ci
npm run lint
npm run format:check
npm run typecheck
```

Run `npm run format` to apply formatting. Keep the root dependency lockfile committed; do not create separate workspace lockfiles.

## Contribution workflow

Create a focused branch per work package, use conventional commits, and open a pull request with validation evidence. Do not merge until required checks pass. Never commit credentials or real patient data.
