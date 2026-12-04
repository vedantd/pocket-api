import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { Database } from "./database";
import { ReadinessProbe } from "./readiness-probe";

@Module({})
export class DatabaseModule {
  static register(connectionString: string): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [
        { provide: Database, useFactory: () => new Database(connectionString) },
        {
          provide: ReadinessProbe,
          useFactory: () => new ReadinessProbe(connectionString),
        },
      ],
      exports: [Database, ReadinessProbe],
    };
  }
}
