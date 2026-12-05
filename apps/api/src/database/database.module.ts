import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { ReadinessProbe } from "./readiness-probe";
import { TenantDatabase } from "./tenant-database";
import { Database } from "./database";

@Module({})
export class DatabaseModule {
  static register(
    connectionString: string,
    maxConnections = 10,
  ): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [
        TenantDatabase,
        {
          provide: Database,
          useFactory: () => new Database(connectionString, maxConnections),
        },
        {
          provide: ReadinessProbe,
          useFactory: () => new ReadinessProbe(connectionString),
        },
      ],
      exports: [Database, ReadinessProbe, TenantDatabase],
    };
  }
}
