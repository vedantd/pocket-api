import { Module } from "@nestjs/common";
import { OrganizationsModule } from "../organizations/organizations.module";
import { EhrDemoController } from "./ehr-demo.controller";
import { EhrDemoService } from "./ehr-demo.service";

@Module({
  imports: [OrganizationsModule],
  controllers: [EhrDemoController],
  providers: [EhrDemoService],
})
export class EhrDemoModule {}
