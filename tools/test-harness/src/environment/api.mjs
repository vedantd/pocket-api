import { createRequire } from "node:module";
import { withPostgres } from "./postgres.mjs";

const require = createRequire(import.meta.url);

// Bind an ephemeral loopback port. The configured Origin is a synthetic
// browser origin used for CSRF assertions, not a running frontend.
export async function withApi(
  operation,
  { appOrigin = "http://localhost:3000", port = 0, googleIdentity } = {},
) {
  return withPostgres(async (database) => {
    const {
      createApplication,
    } = require("../../../../apps/api/dist/application.js");
    const {
      readEnvironment,
    } = require("../../../../apps/api/dist/config/environment.js");
    const {
      EmailDelivery,
    } = require("../../../../apps/api/dist/users/email-delivery.js");
    const {
      Database,
    } = require("../../../../apps/api/dist/database/database.js");
    const {
      assertRestrictedApiRole,
    } = require("../../../../apps/api/dist/database/runtime-role.js");
    const app = await createApplication(
      readEnvironment({
        NODE_ENV: "test",
        DATABASE_URL: database.apiUrl,
        APP_ORIGIN: appOrigin,
        SWAGGER_ENABLED: "false",
        ...(googleIdentity
          ? {
              GOOGLE_CLIENT_ID: "synthetic.apps.googleusercontent.com",
              GOOGLE_CLIENT_SECRET: "synthetic-secret",
            }
          : {}),
      }),
    );
    try {
      if (googleIdentity) {
        const {
          GoogleOidcService,
        } = require("../../../../apps/api/dist/auth/google-oidc.service.js");
        // Replace only the external exchange, never app session or state.
        app.get(GoogleOidcService).exchange = async (code) => {
          if (code !== "synthetic-browser-code") {
            throw new Error("Unexpected synthetic authorization code");
          }
          return googleIdentity;
        };
      }
      // Test mode does not enforce this guard at startup; the harness does.
      await assertRestrictedApiRole(app.get(Database));
      await app.listen(port, "127.0.0.1");
      const address = app.getHttpServer().address();
      if (!address || typeof address === "string") {
        throw new Error("Harness API has no TCP listener");
      }
      return await operation({
        origin: `http://127.0.0.1:${address.port}`,
        appOrigin,
        mailbox: app.get(EmailDelivery),
        database,
      });
    } finally {
      await app.close();
    }
  });
}
