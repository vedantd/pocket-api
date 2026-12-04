import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { DatabaseModule } from "./database/database.module";
import { HealthModule } from "./health/health.module";
import { UsersModule } from "./users/users.module";
import type { Environment } from "./config/environment";

@Module({})
export class AppModule {
  static register(config: Environment): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DatabaseModule.register(config.databaseUrl),
        HealthModule,
        UsersModule,
      ],
    };
  }
}
