import { Module } from "@nestjs/common";
import { OrganizationsModule } from "../organizations/organizations.module";
import { InsuranceController } from "./insurance.controller";
import { InsuranceService } from "./insurance.service";

@Module({
  imports: [OrganizationsModule],
  controllers: [InsuranceController],
  providers: [InsuranceService],
})
export class InsuranceModule {}
