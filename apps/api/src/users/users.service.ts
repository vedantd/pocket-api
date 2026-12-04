import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { Database } from "../database/database";
import { EmailDelivery } from "./email-delivery";
import { hashPassword } from "./password";

const digest = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

@Injectable()
export class UsersService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(EmailDelivery) private readonly mail: EmailDelivery,
  ) {}

  async start(email: string): Promise<{ accepted: true }> {
    const normalized = email.trim().toLowerCase();
    const token = randomBytes(32).toString("base64url");
    const allowed = await this.db.transaction(async (client) => {
      // Per-address fixed-hour limit applies to both existing and unknown accounts.
      const result = await client.query<{ attempts: number }>(
        `INSERT INTO app.auth_rate_limits AS r (scope, ip_hash, window_start, attempts)
         VALUES ('register_email', $1, date_trunc('hour', now()), 1)
         ON CONFLICT (scope, ip_hash) DO UPDATE SET
           window_start = GREATEST(r.window_start, EXCLUDED.window_start),
           attempts = CASE WHEN r.window_start < EXCLUDED.window_start THEN 1
                           ELSE LEAST(r.attempts + 1, 4) END
         RETURNING attempts`,
        [digest(normalized)],
      );
      if ((result.rows[0]?.attempts ?? 4) > 3) return false;
      await client.query(
        "INSERT INTO app.registration_challenges (token_hash, email, expires_at) VALUES ($1,$2,now() + interval '15 minutes')",
        [digest(token), normalized],
      );
      return true;
    });
    // Identical response and mail path regardless of whether an account exists.
    // A delivery failure does not reveal account status; a new request may retry.
    if (allowed) await this.mail.sendToken(normalized, "registration", token);
    return { accepted: true };
  }

  async complete(token: string, password: string): Promise<void> {
    const hash = digest(token);
    // Reject random/expired tokens before running the expensive password hash.
    const candidate = await this.db.query(
      "SELECT 1 FROM app.registration_challenges WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()",
      [hash],
    );
    if (candidate.rowCount !== 1) throw new BadRequestException();
    const passwordHash = await hashPassword(password);
    await this.db.transaction(async (client) => {
      const challenge = await client.query<{ email: string }>(
        `UPDATE app.registration_challenges SET consumed_at = now()
         WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()
         RETURNING email`,
        [hash],
      );
      const email = challenge.rows[0]?.email;
      if (!email) throw new BadRequestException();
      // Existing accounts (including legacy unverified accounts) are never reset.
      // The token proves possession, and password is selected only at redemption.
      await client.query(
        `INSERT INTO app.users (email,password_hash,email_verified_at)
         VALUES ($1,$2,now()) ON CONFLICT (email) DO NOTHING`,
        [email, passwordHash],
      );
    });
  }
}
