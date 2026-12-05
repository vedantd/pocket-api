import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Database } from "../database/database";

const randomToken = () => randomBytes(32).toString("base64url");
const digest = (value: string) =>
  createHash("sha256").update(value).digest();
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

@Injectable()
export class OAuthTransactionService {
  constructor(@Inject(Database) private readonly db: Database) {}

  async start() {
    const state = randomToken();
    const browser = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    await this.db.transaction(async (client) => {
      await client.query(
        `DELETE FROM app.oauth_transactions WHERE state_hash IN (
           SELECT state_hash FROM app.oauth_transactions
           WHERE expires_at <= statement_timestamp()
           ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
         )`,
      );
      await client.query(
        `INSERT INTO app.oauth_transactions
         (state_hash, browser_hash, nonce, verifier, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '10 minutes')`,
        [digest(state), digest(browser), nonce, verifier],
      );
    });
    return {
      state,
      browser,
      nonce,
      challenge: digest(verifier).toString("base64url"),
    };
  }

  async consume(state: string, browser: string) {
    if (!tokenPattern.test(state) || !tokenPattern.test(browser)) {
      throw new UnauthorizedException();
    }
    // DELETE RETURNING is an atomic one-time redemption, across replicas.
    // Consume before provider I/O; any failure requires a fresh flow.
    const result = await this.db.query<{ nonce: string; verifier: string }>(
      `DELETE FROM app.oauth_transactions
       WHERE state_hash = $1 AND browser_hash = $2
       AND expires_at > clock_timestamp()
       RETURNING nonce, verifier`,
      [digest(state), digest(browser)],
    );
    const transaction = result.rows[0];
    if (!transaction) throw new UnauthorizedException();
    return transaction;
  }
}
