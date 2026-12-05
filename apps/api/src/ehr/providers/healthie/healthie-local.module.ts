import { Module } from "@nestjs/common";
import { OrganizationsModule } from "../../../organizations/organizations.module";
import { HealthieLocalController } from "./healthie-local.controller";
import {
  HEALTHIE_LOCAL_ENV,
  HealthieLocalService,
} from "./healthie-local.service";

@Module({
  imports: [OrganizationsModule],
  controllers: [HealthieLocalController],
  providers: [
    HealthieLocalService,
    {
      provide: HEALTHIE_LOCAL_ENV,
      useFactory: () => ({
        NODE_ENV: process.env.NODE_ENV,
        HEALTHIE_SANDBOX_CONFIRMED: process.env.HEALTHIE_SANDBOX_CONFIRMED,
        HEALTHIE_API_KEY: process.env.HEALTHIE_API_KEY,
        HEALTHIE_AUTHORIZATION_SHARD: process.env.HEALTHIE_AUTHORIZATION_SHARD,
        HEALTHIE_LOCAL_ORGANIZATION_ID:
          process.env.HEALTHIE_LOCAL_ORGANIZATION_ID,
        HEALTHIE_LOCAL_CREDENTIAL_REFERENCE:
          process.env.HEALTHIE_LOCAL_CREDENTIAL_REFERENCE,
      }),
    },
  ],
})
export class HealthieLocalModule {}
