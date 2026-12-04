import type { OnApplicationShutdown } from "@nestjs/common";
import { Pool } from "pg";

export class ReadinessProbe implements OnApplicationShutdown {
  private readonly pool: Pool;
  private inFlight: Promise<boolean> | undefined;
  private cached: { value: boolean; expiresAt: number } | undefined;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 1,
      connectionTimeoutMillis: 1000,
      query_timeout: 1500,
      statement_timeout: 1000,
      idleTimeoutMillis: 5000,
    });
    this.pool.on("error", () => {
      this.cached = undefined;
    });
  }

  ready(): Promise<boolean> {
    if (this.cached && this.cached.expiresAt > Date.now()) {
      return Promise.resolve(this.cached.value);
    }
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.pool
      .query("SELECT 1")
      .then(
        () => true,
        () => false,
      )
      .then((value) => {
        this.cached = { value, expiresAt: Date.now() + 1000 };
        return value;
      })
      .finally(() => {
        this.inFlight = undefined;
      });
    return this.inFlight;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
