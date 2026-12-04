import { createHash } from "node:crypto";
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Database } from "../database/database";
import type { AuthRequest } from "./session-http";

type Scope = "register" | "register_complete" | "login" | "invitation_accept";
const limits: Record<Scope, number> = {
  register: 10,
  register_complete: 10,
  login: 20,
  invitation_accept: 30,
};
const RATE_LIMIT_SCOPE = Symbol("RATE_LIMIT_SCOPE");
export const AuthRateLimit = (scope: Scope) =>
  SetMetadata(RATE_LIMIT_SCOPE, scope);

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const scope = this.reflector.get<Scope>(
      RATE_LIMIT_SCOPE,
      context.getHandler(),
    );
    if (!scope) throw new Error("Authentication rate limit scope missing");
    const req = context.switchToHttp().getRequest<AuthRequest>();
    // Only use the IP computed by Express with explicitly configured proxy trust.
    const ip = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const hash = createHash("sha256").update(ip).digest();
    const limit = limits[scope];
    const result = await this.db.query<{ attempts: number }>(
      `INSERT INTO app.auth_rate_limits AS r (scope, ip_hash, window_start, attempts)
       VALUES ($1, $2, date_trunc('minute', now()), 1)
       ON CONFLICT (scope, ip_hash) DO UPDATE SET
         window_start = GREATEST(r.window_start, EXCLUDED.window_start),
         attempts = CASE WHEN r.window_start < EXCLUDED.window_start THEN 1
                         ELSE LEAST(r.attempts + 1, $3::integer + 1) END
       RETURNING attempts`,
      [scope, hash, limit],
    );
    if ((result.rows[0]?.attempts ?? limit + 1) > limit) {
      throw new HttpException(
        "Too many requests",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
