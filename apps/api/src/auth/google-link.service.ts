import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Database } from "../database/database";
import type { VerifiedGoogleIdentity } from "./external-identity.service";
import type { Actor } from "./session-http";

const digest = (value: string) => createHash("sha256").update(value).digest();

@Injectable()
export class GoogleLinkService {
  constructor(@Inject(Database) private readonly db: Database) {}

  async status(actor: Actor) {
    const result = await this.db.query<{
      password: boolean;
      google: boolean;
    }>(
      `SELECT u.password_hash IS NOT NULL AS password,
         EXISTS (SELECT 1 FROM app.external_identities i
                 WHERE i.user_id = u.id AND i.provider = 'google') AS google
       FROM app.users u WHERE u.id = $1 AND u.email_verified_at IS NOT NULL`,
      [actor.userId],
    );
    const methods = result.rows[0];
    if (!methods) throw new UnauthorizedException();
    return methods;
  }

  async prepare(sessionId: string, identity: VerifiedGoogleIdentity) {
    const email = identity.email.trim().toLowerCase();
    if (
      !identity.authoritativeEmail ||
      !/^[!-~]{1,255}$/.test(identity.subject) ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new UnauthorizedException();
    }
    const token = randomBytes(32).toString("base64url");
    const result = await this.db.query(
      `INSERT INTO app.google_link_proofs
       (proof_hash, session_id, subject, email, expires_at)
       SELECT $1, s.id, $3, $4, now() + interval '5 minutes'
       FROM app.sessions s JOIN app.users u ON u.id = s.user_id
       WHERE s.id = $2 AND s.revoked_at IS NULL AND s.expires_at > now()
       AND u.email_verified_at IS NOT NULL AND u.password_hash IS NOT NULL
       AND u.email = $4`,
      [digest(token), sessionId, identity.subject, email],
    );
    if (result.rowCount !== 1) throw new UnauthorizedException();
    return token;
  }

  async confirm(actor: Actor, token: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new UnauthorizedException();
    }
    const linked = await this.db.transaction(async (client) => {
      // The exact originating session must still be valid. Serialize with
      // session revocation; a stale SessionGuard result is insufficient.
      const session = await client.query<{ email: string }>(
        `SELECT u.email FROM app.sessions s
         JOIN app.users u ON u.id = s.user_id
         WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL
         AND s.expires_at > clock_timestamp()
         AND u.email_verified_at IS NOT NULL AND u.password_hash IS NOT NULL
         FOR UPDATE OF s`,
        [actor.sessionId, actor.userId],
      );
      const current = session.rows[0];
      if (!current) return false;
      const proof = await client.query<{ subject: string; email: string }>(
        `DELETE FROM app.google_link_proofs
         WHERE proof_hash = $1 AND session_id = $2
         AND expires_at > clock_timestamp() RETURNING subject, email`,
        [digest(token), actor.sessionId],
      );
      const identity = proof.rows[0];
      if (!identity || identity.email !== current.email) return false;
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        ["oauth:google:" + identity.subject],
      );
      // Never move an existing identity, and never replace a different
      // linked Google subject. Constraints arbitrate concurrent requests.
      const result = await client.query(
        `INSERT INTO app.external_identities (provider, subject, user_id)
         VALUES ('google', $1, $2) ON CONFLICT DO NOTHING`,
        [identity.subject, actor.userId],
      );
      if (result.rowCount === 1) return true;
      const existing = await client.query(
        `SELECT 1 FROM app.external_identities
         WHERE provider = 'google' AND subject = $1 AND user_id = $2`,
        [identity.subject, actor.userId],
      );
      return existing.rowCount === 1;
    });
    if (!linked) throw new UnauthorizedException();
  }
}
