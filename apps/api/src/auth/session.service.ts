import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Database } from "../database/database";
import { verifyPassword } from "../users/password";
import { RateLimiter } from "./rate-limiter";
import type { Actor } from "./session-http";
import { SESSION_TTL_SECONDS } from "./session-http";

interface CredentialRow {
  id: string;
  email: string;
  password_hash: string | null;
}

interface SessionRow {
  id: string;
  user_id: string;
  email: string;
}

const dummyHash = [
  "scrypt",
  "v1",
  Buffer.alloc(16).toString("base64url"),
  Buffer.alloc(64).toString("base64url"),
].join("$");
const digest = (token: string): Buffer =>
  createHash("sha256").update(token).digest();

@Injectable()
export class SessionService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  async login(email: string, password: string): Promise<{ token: string }> {
    const normalized = email.trim().toLowerCase();
    await this.limiter.require("login_email", normalized);
    const result = await this.db.query<CredentialRow>(
      "SELECT id, email, password_hash FROM app.users WHERE email = $1 AND email_verified_at IS NOT NULL",
      [normalized],
    );
    const user = result.rows[0];
    const valid = await verifyPassword(
      password,
      user?.password_hash ?? dummyHash,
    );
    if (!user?.password_hash || !valid) throw new UnauthorizedException();
    return this.issue(user.id);
  }

  async requirePassword(actor: Actor, password: string): Promise<void> {
    await this.limiter.require("login_email", actor.email);
    const result = await this.db.query<CredentialRow>(
      "SELECT id, email, password_hash FROM app.users WHERE id = $1 AND email_verified_at IS NOT NULL",
      [actor.userId],
    );
    const user = result.rows[0];
    const valid = await verifyPassword(
      password,
      user?.password_hash ?? dummyHash,
    );
    if (!user?.password_hash || !valid) throw new UnauthorizedException();
  }

  // Call only after the chosen authentication method has verified identity.
  async issue(userId: string): Promise<{ token: string }> {
    const token = randomBytes(32).toString("base64url");
    await this.db.query(
      `INSERT INTO app.sessions (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3::double precision))`,
      [userId, digest(token), SESSION_TTL_SECONDS],
    );
    return { token };
  }

  async authenticate(token: string | undefined): Promise<Actor> {
    if (!token) throw new UnauthorizedException();
    const result = await this.db.query<SessionRow>(
      `SELECT s.id, s.user_id, u.email
       FROM app.sessions s JOIN app.users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.email_verified_at IS NOT NULL`,
      [digest(token)],
    );
    const session = result.rows[0];
    if (!session) throw new UnauthorizedException();
    return {
      userId: session.user_id,
      email: session.email,
      sessionId: session.id,
    };
  }

  async revoke(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.db.query(
      "UPDATE app.sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
      [digest(token)],
    );
  }
}
