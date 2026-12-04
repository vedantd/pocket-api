import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { Database } from "./database";

@Module({})
export class DatabaseModule {
  static register(connectionString: string): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [
        { provide: Database, useFactory: () => new Database(connectionString) },
      ],
      exports: [Database],
    };
  }
}
