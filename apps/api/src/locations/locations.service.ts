import { Inject, Injectable } from "@nestjs/common";
import { TenantDatabase } from "../database/tenant-database";

interface LocationRow {
  id: string;
  name: string;
  is_default: boolean;
}

@Injectable()
export class LocationsService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async list(actorId: string, organizationId: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        const result = await client.query<LocationRow>(
          `SELECT id,name,is_default FROM app.clinic_locations
           WHERE organization_id = $1 ORDER BY is_default DESC,id LIMIT 100`,
          [organizationId],
        );
        return {
          locations: result.rows.map((row) => ({
            id: row.id,
            name: row.name,
            isDefault: row.is_default,
          })),
        };
      },
    );
  }
}
