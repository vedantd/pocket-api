import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { TenantDatabase } from "../database/tenant-database";
import { demoMapping, demoVisit } from "./ehr-demo-fixture";
import { importR4Visit } from "./import-r4-visit";

@Injectable()
export class EhrDemoService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async sync(actorId: string, organizationId: string, serviceDate: string) {
    if (serviceDate < "1900-01-01" || serviceDate > "9998-12-31") {
      throw new BadRequestException();
    }
    // Provision one deterministic connection per tenant. A separate
    // transaction allows the import to recheck authorization after setup.
    const connectionId = await this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        await client.query(
          `INSERT INTO app.ehr_connections (organization_id,source_key)
           VALUES ($1,'synthetic') ON CONFLICT (organization_id,source_key) DO NOTHING`,
          [organizationId],
        );
        const result = await client.query<{ id: string }>(
          `SELECT id FROM app.ehr_connections
           WHERE organization_id = $1 AND source_key = 'synthetic'`,
          [organizationId],
        );
        const row = result.rows[0];
        if (!row) throw new Error("Synthetic connection unavailable");
        return row.id;
      },
    );
    return importR4Visit(
      this.tenant,
      actorId,
      organizationId,
      connectionId,
      demoVisit(serviceDate),
      demoMapping,
    );
  }
}
