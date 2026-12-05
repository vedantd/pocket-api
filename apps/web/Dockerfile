# Build from the repository root. The API DNS name is a build-time setting.
ARG NODE_IMAGE=node:22.16.0-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --include=dev
COPY tsconfig.base.json ./
COPY apps/web apps/web
ARG API_INTERNAL_ORIGIN=http://api:3001
ENV API_INTERNAL_ORIGIN=${API_INTERNAL_ORIGIN}
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @clearcheck/web

FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --omit=dev --workspace @clearcheck/web

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ARG API_INTERNAL_ORIGIN=http://api:3001
ENV API_INTERNAL_ORIGIN=${API_INTERNAL_ORIGIN}
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/web/.next ./apps/web/.next
COPY apps/web/package.json apps/web/next.config.mjs ./apps/web/
WORKDIR /app/apps/web
USER node
EXPOSE 3000
CMD ["node", "../../node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
