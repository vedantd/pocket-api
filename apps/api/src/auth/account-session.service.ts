import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Database } from "../database/database";
import type { Actor } from "./session-http";

@Injectable()
export class AccountSessionService {
  constructor(@Inject(Database) private readonly db: Database) {}

  async list(actor: Actor) {
    const result = await this.db.query<{
      id: string;
      created_at: Date;
      expires_at: Date;
    }>(
      `SELECT id, created_at, expires_at FROM app.sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
       ORDER BY (id = $2) DESC, created_at DESC, id DESC LIMIT 101`,
      [actor.userId, actor.sessionId],
    );
    return {
      sessions: result.rows.slice(0, 100).map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        current: row.id === actor.sessionId,
      })),
      truncated: result.rows.length > 100,
    };
  }

  async revokeOther(actor: Actor, targetId?: string): Promise<void> {
    await this.db.transaction(async (client) => {
      // Serialize account-wide revocation operations. Never accept a user ID
      // from the request or revoke the current session through this endpoint.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        ["account-sessions:" + actor.userId],
      );
      const current = await client.query(
        `SELECT id FROM app.sessions
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
         AND expires_at > clock_timestamp() FOR UPDATE`,
        [actor.sessionId, actor.userId],
      );
      if (current.rowCount !== 1) throw new UnauthorizedException();
      await client.query(
        `UPDATE app.sessions SET revoked_at = clock_timestamp()
         WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL
         AND expires_at > clock_timestamp()
         AND ($3::uuid IS NULL OR id = $3::uuid)`,
        [actor.userId, actor.sessionId, targetId ?? null],
      );
    });
  }
}
