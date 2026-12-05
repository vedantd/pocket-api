import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { recordAudit } from "../audit/record-audit";
import { TenantDatabase } from "../database/tenant-database";
import type {
  CreateAppointmentDto,
  RescheduleAppointmentDto,
  ScheduleDto,
} from "./appointments.dto";

interface AppointmentRow {
  id: string;
  patient_id: string;
  policy_id: string;
  scheduled_at: Date;
  time_zone: string;
  service_date: string;
  service_type: string;
  status: string;
  revision: number;
  created_at: Date;
}

const fields = `id,patient_id,policy_id,scheduled_at,time_zone,
  to_char(service_date,'YYYY-MM-DD') AS service_date,service_type,status,revision,created_at`;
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
  revision: row.revision,
  createdAt: row.created_at.toISOString(),
});

function parseInstant(input: ScheduleDto): Date {
  const instant = new Date(input.scheduledAt);
  if (
    !Number.isFinite(instant.getTime()) ||
    instant.getUTCFullYear() < 1900 ||
    instant.getUTCFullYear() > 9998
  ) {
    throw new BadRequestException();
  }
  return instant;
}

async function requireZone(
  client: PoolClient,
  timeZone: string,
): Promise<void> {
  const zone = await client.query(
    "SELECT name FROM pg_catalog.pg_timezone_names WHERE name = $1",
    [timeZone],
  );
  if (!zone.rowCount) throw new BadRequestException();
}

async function lockEnabledPolicy(
  client: PoolClient,
  organizationId: string,
  patientId: string,
  policyId: string,
): Promise<void> {
  const policy = await client.query(
    `SELECT id FROM app.insurance_policies
     WHERE organization_id = $1 AND patient_id = $2 AND id = $3 AND enabled
     FOR SHARE`,
    [organizationId, patientId, policyId],
  );
  if (!policy.rowCount) throw new NotFoundException();
}

// Existing appointment mutations lock the appointment before the policy.
// Future eligibility submission must follow the same ordering.
async function lockScheduledAppointment(
  client: PoolClient,
  organizationId: string,
  appointmentId: string,
  revision: number,
): Promise<AppointmentRow> {
  const result = await client.query<AppointmentRow>(
    `SELECT ${fields} FROM app.appointments
     WHERE organization_id = $1 AND id = $2 FOR NO KEY UPDATE`,
    [organizationId, appointmentId],
  );
  const row = result.rows[0];
  if (!row) throw new NotFoundException();
  if (row.status !== "scheduled" || row.revision !== revision) {
    throw new ConflictException();
  }
  return row;
}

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
    const instant = parseInstant(input);
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        await requireZone(client, input.timeZone);
        await lockEnabledPolicy(
          client,
          organizationId,
          input.patientId,
          input.policyId,
        );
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

  async cancel(
    actorId: string,
    organizationId: string,
    appointmentId: string,
    revision: number,
  ) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        await lockScheduledAppointment(
          client,
          organizationId,
          appointmentId,
          revision,
        );
        const result = await client.query<AppointmentRow>(
          `UPDATE app.appointments SET status = 'cancelled', revision = revision + 1
           WHERE organization_id = $1 AND id = $2 RETURNING ${fields}`,
          [organizationId, appointmentId],
        );
        const row = result.rows[0];
        if (!row) throw new Error("Appointment update returned no row");
        await recordAudit(client, {
          organizationId,
          actorId,
          action: "APPOINTMENT_CANCELLED",
          resourceId: row.id,
        });
        return summary(row);
      },
    );
  }

  async reschedule(
    actorId: string,
    organizationId: string,
    appointmentId: string,
    input: RescheduleAppointmentDto,
  ) {
    const instant = parseInstant(input);
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        await requireZone(client, input.timeZone);
        const current = await lockScheduledAppointment(
          client,
          organizationId,
          appointmentId,
          input.revision,
        );
        await lockEnabledPolicy(
          client,
          organizationId,
          current.patient_id,
          input.policyId,
        );
        const result = await client.query<AppointmentRow>(
          `UPDATE app.appointments
           SET scheduled_at = $3::timestamptz, time_zone = $4,
               service_date = ($3::timestamptz AT TIME ZONE $4)::date,
               policy_id = $5, revision = revision + 1
           WHERE organization_id = $1 AND id = $2 RETURNING ${fields}`,
          [
            organizationId,
            appointmentId,
            instant.toISOString(),
            input.timeZone,
            input.policyId,
          ],
        );
        const row = result.rows[0];
        if (!row) throw new Error("Appointment update returned no row");
        await recordAudit(client, {
          organizationId,
          actorId,
          action: "APPOINTMENT_RESCHEDULED",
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
