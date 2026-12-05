import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { recordAudit } from "../audit/record-audit";
import { TenantDatabase } from "../database/tenant-database";
import type { CreateAppointmentDto } from "./appointments.dto";

interface AppointmentRow {
  id: string;
  patient_id: string;
  policy_id: string;
  scheduled_at: Date;
  time_zone: string;
  service_date: string;
  service_type: string;
  status: string;
  created_at: Date;
}

const fields = `id,patient_id,policy_id,scheduled_at,time_zone,
  to_char(service_date,'YYYY-MM-DD') AS service_date,service_type,status,created_at`;
const pageSize = 50;
const summary = (row: AppointmentRow) => ({
  id: row.id,
  patientId: row.patient_id,
  policyId: row.policy_id,
  scheduledAt: row.scheduled_at.toISOString(),
  timeZone: row.time_zone,
  serviceDate: row.service_date,
  serviceType: row.service_type,
  status: row.status,
  createdAt: row.created_at.toISOString(),
});

@Injectable()
export class AppointmentsService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async create(
    actorId: string,
    organizationId: string,
    input: CreateAppointmentDto,
  ) {
    const instant = new Date(input.scheduledAt);
    if (
      !Number.isFinite(instant.getTime()) ||
      instant.getUTCFullYear() < 1900 ||
      instant.getUTCFullYear() > 9998
    ) {
      throw new BadRequestException();
    }
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        const zone = await client.query(
          "SELECT name FROM pg_catalog.pg_timezone_names WHERE name = $1",
          [input.timeZone],
        );
        if (!zone.rowCount) throw new BadRequestException();
        // FOR SHARE conflicts with the enabled-column update. Recheck the
        // enabled predicate after waiting for a concurrent policy disable.
        const policy = await client.query(
          `SELECT id FROM app.insurance_policies
           WHERE organization_id = $1 AND patient_id = $2 AND id = $3 AND enabled
           FOR SHARE`,
          [organizationId, input.patientId, input.policyId],
        );
        if (!policy.rowCount) throw new NotFoundException();
        const result = await client.query<AppointmentRow>(
          `INSERT INTO app.appointments
           (organization_id,patient_id,policy_id,scheduled_at,time_zone,service_date,service_type)
           SELECT organization_id,patient_id,id,$4::timestamptz,$5,
                  ($4::timestamptz AT TIME ZONE $5)::date,$6
           FROM app.insurance_policies
           WHERE organization_id = $1 AND patient_id = $2 AND id = $3 AND enabled
           RETURNING ${fields}`,
          [
            organizationId,
            input.patientId,
            input.policyId,
            instant.toISOString(),
            input.timeZone,
            input.serviceType,
          ],
        );
        const row = result.rows[0];
        if (!row) throw new NotFoundException();
        await recordAudit(client, {
          organizationId,
          actorId,
          action: "APPOINTMENT_CREATED",
          resourceId: row.id,
        });
        return summary(row);
      },
    );
  }

  async get(actorId: string, organizationId: string, appointmentId: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        const result = await client.query<AppointmentRow>(
          `SELECT ${fields} FROM app.appointments WHERE organization_id = $1 AND id = $2`,
          [organizationId, appointmentId],
        );
        const row = result.rows[0];
        if (!row) throw new NotFoundException();
        return summary(row);
      },
    );
  }

  async list(actorId: string, organizationId: string, after?: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        const result = await client.query<AppointmentRow>(
          `SELECT ${fields} FROM app.appointments
           WHERE organization_id = $1 AND (
             $2::uuid IS NULL OR (scheduled_at,id) > (
               SELECT scheduled_at,id FROM app.appointments
               WHERE organization_id = $1 AND id = $2
             )
           )
           ORDER BY scheduled_at,id LIMIT $3`,
          [organizationId, after ?? null, pageSize + 1],
        );
        const rows = result.rows.slice(0, pageSize);
        return {
          appointments: rows.map(summary),
          nextCursor:
            result.rows.length > pageSize ? (rows.at(-1)?.id ?? null) : null,
        };
      },
    );
  }
}
