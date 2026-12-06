import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Database } from "../database/database";
import { createReviewerWorkspace } from "./reviewer-workspace";

// Only the server-side OIDC verifier may construct this input. It is never
// accepted from a request body or an unverified JWT.
export interface VerifiedGoogleIdentity {
  subject: string;
  email: string;
  authoritativeEmail: boolean;
}

@Injectable()
export class ExternalIdentityService {
  constructor(@Inject(Database) private readonly db: Database) {}

  async resolveGoogle(
    identity: VerifiedGoogleIdentity,
    reviewerMode = false,
  ): Promise<string> {
    const email = identity.email.trim().toLowerCase();
    if (
      !identity.authoritativeEmail ||
      !/^[!-~]{1,255}$/.test(identity.subject) ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new UnauthorizedException();
    }
    return this.db.transaction(async (client) => {
      // Serialize first sign-in by provider subject across API replicas.
      // The unique email constraint also serializes distinct identities
      // claiming the same address, including password registration.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        ["oauth:google:" + identity.subject],
      );
      const existing = await client.query<{ id: string; email: string }>(
        `SELECT u.id, u.email FROM app.external_identities i
         JOIN app.users u ON u.id = i.user_id
         WHERE i.provider = 'google' AND i.subject = $1
         AND u.email_verified_at IS NOT NULL`,
        [identity.subject],
      );
      const mapped = existing.rows[0];
      if (mapped) {
        // An address change must be verified through a separate account
        // management workflow. Never silently change invitation identity.
        if (mapped.email !== email) throw new UnauthorizedException();
        return mapped.id;
      }

      const created = await client.query<{ id: string }>(
        `INSERT INTO app.users (email, password_hash, email_verified_at)
         VALUES ($1, NULL, now()) ON CONFLICT (email) DO NOTHING
         RETURNING id`,
        [email],
      );
      const userId = created.rows[0]?.id;
      // Existing password accounts require explicit, reauthenticated linking.
      // A matching email, even if verified, never grants their memberships.
      if (!userId) throw new UnauthorizedException();
      await client.query(
        `INSERT INTO app.external_identities (provider, subject, user_id)
         VALUES ('google', $1, $2)`,
        [identity.subject, userId],
      );
      if (reviewerMode) await createReviewerWorkspace(client, userId);
      return userId;
    });
  }
}
