import { createHash } from "node:crypto";
import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { Database } from "../database/database";

const policies = {
  register_ip: { limit: 10, window: "minute" },
  register_complete_ip: { limit: 10, window: "minute" },
  register_email: { limit: 3, window: "hour" },
  login_ip: { limit: 20, window: "minute" },
  login_email: { limit: 10, window: "minute" },
  invitation_accept_ip: { limit: 30, window: "minute" },
  google_start_ip: { limit: 20, window: "minute" },
  google_callback_ip: { limit: 20, window: "minute" },
} as const;

export type RateLimitScope = keyof typeof policies;
export type IpRateLimitScope = Extract<RateLimitScope, `${string}_ip`>;

@Injectable()
export class RateLimiter {
  constructor(@Inject(Database) private readonly db: Database) {}

  async take(scope: RateLimitScope, key: string): Promise<boolean> {
    const { limit, window } = policies[scope];
    const hash = createHash("sha256").update(key).digest();
    // Atomic upsert shares counters across instances. GREATEST prevents an
    // older transaction's clock from resetting a newer window.
    const result = await this.db.query<{ attempts: number }>(
      `INSERT INTO app.auth_rate_limits AS r
         (scope,key_hash,window_start,attempts)
       VALUES ($1,$2,date_trunc($3,clock_timestamp()),1)
       ON CONFLICT (scope,key_hash) DO UPDATE SET
         window_start = GREATEST(r.window_start,EXCLUDED.window_start),
         attempts = CASE WHEN r.window_start < EXCLUDED.window_start THEN 1
                         ELSE LEAST(r.attempts + 1,$4::integer + 1) END
       RETURNING attempts`,
      [scope, hash, window, limit],
    );
    return (result.rows[0]?.attempts ?? limit + 1) <= limit;
  }

  async require(scope: RateLimitScope, key: string): Promise<void> {
    if (!(await this.take(scope, key))) {
      throw new HttpException(
        "Too many requests",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
