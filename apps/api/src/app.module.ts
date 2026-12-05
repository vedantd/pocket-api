import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { AuditHistoryModule } from "./audit/audit-history.module";
import { AppointmentsModule } from "./appointments/appointments.module";
import { AuthModule } from "./auth/auth.module";
import { RequestSecurityModule } from "./auth/request-security.module";
import { DatabaseModule } from "./database/database.module";
import { EmailModule } from "./users/email.module";
import { UsersModule } from "./users/users.module";
import { OrganizationsModule } from "./organizations/organizations.module";
import { InsuranceModule } from "./insurance/insurance.module";
import { PatientsModule } from "./patients/patients.module";
import { VerificationsModule } from "./verifications/verifications.module";
import { LocationsModule } from "./locations/locations.module";
import { HealthModule } from "./health/health.module";
import { EhrDemoModule } from "./ehr/ehr-demo.module";
import { HealthieLocalModule } from "./ehr/providers/healthie/healthie-local.module";
import type { Environment } from "./config/environment";

@Module({})
export class AppModule {
  static register(config: Environment): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DatabaseModule.register(config.databaseUrl, config.databasePoolMax),
        HealthModule,
        RequestSecurityModule,
        EmailModule.register(config),
        UsersModule,
        AuthModule.register(config),
        OrganizationsModule,
        PatientsModule,
        InsuranceModule,
        AppointmentsModule,
        LocationsModule,
        VerificationsModule,
        AuditHistoryModule,
        ...(config.nodeEnv !== "production" ? [EhrDemoModule] : []),
        ...(config.nodeEnv === "development" && config.healthieLocalHttpEnabled
          ? [HealthieLocalModule]
          : []),
      ],
    };
  }
}
