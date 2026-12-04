import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { RateLimiter } from "../auth/rate-limiter";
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
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  async start(email: string): Promise<{ accepted: true }> {
    const normalized = email.trim().toLowerCase();
    if (!(await this.limiter.take("register_email", normalized))) {
      return { accepted: true };
    }
    const token = randomBytes(32).toString("base64url");
    await this.db.transaction(async (client) => {
      // Bounded opportunistic cleanup, without blocking other redemptions.
      await client.query(
        `DELETE FROM app.registration_challenges WHERE token_hash IN (
           SELECT token_hash FROM app.registration_challenges
           WHERE expires_at <= now() ORDER BY expires_at
           LIMIT 100 FOR UPDATE SKIP LOCKED
         )`,
      );
      await client.query(
        "INSERT INTO app.registration_challenges (token_hash,email,expires_at) VALUES ($1,$2,now() + interval '15 minutes')",
        [digest(token), normalized],
      );
    });
    // Same response regardless of account existence or delivery outcome.
    await this.mail.sendToken(normalized, "registration", token);
    return { accepted: true };
  }

  async complete(token: string, password: string): Promise<void> {
    const hash = digest(token);
    const candidate = await this.db.query(
      "SELECT 1 FROM app.registration_challenges WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()",
      [hash],
    );
    if (candidate.rowCount !== 1) throw new BadRequestException();
    const passwordHash = await hashPassword(password);
    await this.db.transaction(async (client) => {
      const challenge = await client.query<{ email: string }>(
        `UPDATE app.registration_challenges SET consumed_at = clock_timestamp()
         WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > clock_timestamp()
         RETURNING email`,
        [hash],
      );
      const email = challenge.rows[0]?.email;
      if (!email) throw new BadRequestException();
      // Never reset an existing account via registration.
      await client.query(
        `INSERT INTO app.users (email,password_hash,email_verified_at)
         VALUES ($1,$2,now()) ON CONFLICT (email) DO NOTHING`,
        [email, passwordHash],
      );
    });
  }
}
