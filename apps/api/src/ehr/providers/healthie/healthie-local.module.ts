import { Module } from "@nestjs/common";
import { OrganizationsModule } from "../../../organizations/organizations.module";
import { VerificationsModule } from "../../../verifications/verifications.module";
import { HealthieIntakeController } from "./healthie-intake.controller";
import { HealthieIntakeService } from "./healthie-intake.service";
import { HealthieLocalSyncService } from "./healthie-local-sync.service";
import { HealthieLocalController } from "./healthie-local.controller";
import {
  HEALTHIE_LOCAL_ENV,
  HealthieLocalService,
} from "./healthie-local.service";

@Module({
  imports: [OrganizationsModule, VerificationsModule],
  controllers: [HealthieLocalController, HealthieIntakeController],
  providers: [
    HealthieLocalService,
    HealthieLocalSyncService,
    HealthieIntakeService,
    {
      provide: HEALTHIE_LOCAL_ENV,
      useFactory: () => ({
        NODE_ENV: process.env.NODE_ENV,
        HEALTHIE_LOCAL_HTTP_ENABLED: process.env.HEALTHIE_LOCAL_HTTP_ENABLED,
        HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED:
          process.env.HEALTHIE_STEDI_SANDBOX_QUEUE_ENABLED,
        COVERAGE_PROVIDER: process.env.COVERAGE_PROVIDER,
        STEDI_SANDBOX_CONFIRMED: process.env.STEDI_SANDBOX_CONFIRMED,
        HEALTHIE_SANDBOX_CONFIRMED: process.env.HEALTHIE_SANDBOX_CONFIRMED,
        HEALTHIE_API_KEY: process.env.HEALTHIE_API_KEY,
        HEALTHIE_AUTHORIZATION_SHARD: process.env.HEALTHIE_AUTHORIZATION_SHARD,
        HEALTHIE_LOCAL_ORGANIZATION_ID:
          process.env.HEALTHIE_LOCAL_ORGANIZATION_ID,
        HEALTHIE_LOCAL_CREDENTIAL_REFERENCE:
          process.env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE,
        HEALTHIE_LOCAL_SYNC_ENABLED: process.env.HEALTHIE_LOCAL_SYNC_ENABLED,
        HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED:
          process.env.HEALTHIE_SYNTHETIC_FIXTURE_CONFIRMED,
        HEALTHIE_SYNTHETIC_ORGANIZATION_ID:
          process.env.HEALTHIE_SYNTHETIC_ORGANIZATION_ID,
        HEALTHIE_SYNTHETIC_PATIENT_ID:
          process.env.HEALTHIE_SYNTHETIC_PATIENT_ID,
        HEALTHIE_LOCAL_SYNC_START: process.env.HEALTHIE_LOCAL_SYNC_START,
        HEALTHIE_LOCAL_SYNC_END: process.env.HEALTHIE_LOCAL_SYNC_END,
        HEALTHIE_INTAKE_WRITE_ENABLED:
          process.env.HEALTHIE_INTAKE_WRITE_ENABLED,
        HEALTHIE_INTAKE_STEDI_ENABLED:
          process.env.HEALTHIE_INTAKE_STEDI_ENABLED,
        HEALTHIE_INTAKE_STEDI_PLAN_ID:
          process.env.HEALTHIE_INTAKE_STEDI_PLAN_ID,
        HEALTHIE_INTAKE_SUMMARY_ENABLED:
          process.env.HEALTHIE_INTAKE_SUMMARY_ENABLED,
        HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED:
          process.env.HEALTHIE_DEMO_NOTIFICATIONS_ISOLATED,
        HEALTHIE_DEMO_GROUP_ID: process.env.HEALTHIE_DEMO_GROUP_ID,
        HEALTHIE_DEMO_SEED_PROVIDER_ID:
          process.env.HEALTHIE_DEMO_SEED_PROVIDER_ID,
        HEALTHIE_DEMO_SEED_PLAN_A: process.env.HEALTHIE_DEMO_SEED_PLAN_A,
        HEALTHIE_DEMO_SEED_PLAN_B: process.env.HEALTHIE_DEMO_SEED_PLAN_B,
        HEALTHIE_DEMO_APPOINTMENT_TYPE_ID:
          process.env.HEALTHIE_DEMO_APPOINTMENT_TYPE_ID,
      }),
    },
  ],
})
export class HealthieLocalModule {}
