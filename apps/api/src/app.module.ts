import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import type { Environment } from "./config/environment";
import { DatabaseModule } from "./database/database.module";
import { HealthModule } from "./health/health.module";
import { OrganizationsModule } from "./organizations/organizations.module";
import { UsersModule } from "./users/users.module";

@Module({})
export class AppModule {
  static register(config: Environment): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DatabaseModule.register(config.databaseUrl),
        HealthModule,
        AuthModule.register(config),
        UsersModule.register(config),
        OrganizationsModule,
      ],
    };
  }
}
