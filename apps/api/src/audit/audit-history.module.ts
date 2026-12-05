import { Module } from "@nestjs/common";
import { OrganizationsModule } from "../organizations/organizations.module";
import { AuditHistoryController } from "./audit-history.controller";

@Module({
  imports: [OrganizationsModule],
  controllers: [AuditHistoryController],
})
export class AuditHistoryModule {}
