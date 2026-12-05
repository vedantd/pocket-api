import { Logger } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { Pool } from "pg";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";

export class Database implements OnApplicationShutdown {
  private readonly pool: Pool;

  constructor(connectionString: string, maxConnections = 10) {
    this.pool = new Pool({
      connectionString,
      max: maxConnections,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 30000,
      query_timeout: 5000,
      statement_timeout: 4000,
      lock_timeout: 2000,
      idle_in_transaction_session_timeout: 10000,
    });
    this.pool.on("error", () => {
      Logger.error("Unexpected idle database connection error", "Database");
    });
  }

  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    values: unknown[] = [],
  ): Promise<QueryResult<T>> {
    return this.pool.query<T>(sql, values);
  }

  async transaction<T>(
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query("BEGIN");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        discard = true;
      }
      // A transport error during COMMIT can leave the outcome unknown.
      // Callers must not blindly retry a non-idempotent operation.
      throw error;
    } finally {
      client.release(discard);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
