import { Module } from "@nestjs/common";
import { OrganizationsModule } from "../organizations/organizations.module";
import { VerificationsModule } from "../verifications/verifications.module";
import { EhrDemoController } from "./ehr-demo.controller";
import { EhrDemoService } from "./ehr-demo.service";

@Module({
  imports: [OrganizationsModule, VerificationsModule],
  controllers: [EhrDemoController],
  providers: [EhrDemoService],
})
export class EhrDemoModule {}
