import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { recordAudit } from "../audit/record-audit";
import { TenantDatabase } from "../database/tenant-database";
import type { CreatePatientDto } from "./patients.dto";

interface PatientRow {
  id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  created_at: Date;
}

const fields =
  "id, first_name, last_name, to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth, created_at";
const patient = (row: PatientRow) => ({
  id: row.id,
  firstName: row.first_name,
  lastName: row.last_name,
  dateOfBirth: row.date_of_birth,
  createdAt: row.created_at.toISOString(),
});
const pageSize = 50;

@Injectable()
export class PatientsService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async create(
    actorId: string,
    organizationId: string,
    input: CreatePatientDto,
  ) {
    if (
      input.dateOfBirth < "1900-01-01" ||
      input.dateOfBirth > new Date().toISOString().slice(0, 10)
    ) {
      throw new BadRequestException();
    }
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (c) => {
        const result = await c.query<PatientRow>(
          `INSERT INTO app.patients (organization_id,first_name,last_name,date_of_birth)
         VALUES ($1,$2,$3,$4::date) RETURNING ${fields}`,
          [organizationId, input.firstName, input.lastName, input.dateOfBirth],
        );
        const row = result.rows[0];
        if (!row) throw new Error("Patient insert returned no row");
        await recordAudit(c, {
          organizationId,
          actorId,
          action: "PATIENT_CREATED",
          resourceId: row.id,
        });
        return patient(row);
      },
    );
  }

  async get(actorId: string, organizationId: string, patientId: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (c) => {
        const result = await c.query<PatientRow>(
          `SELECT ${fields} FROM app.patients WHERE organization_id = $1 AND id = $2`,
          [organizationId, patientId],
        );
        const row = result.rows[0];
        if (!row) throw new NotFoundException();
        return patient(row);
      },
    );
  }

  async list(actorId: string, organizationId: string, after?: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (c) => {
        const result = await c.query<PatientRow>(
          `SELECT ${fields} FROM app.patients
         WHERE organization_id = $1 AND ($2::uuid IS NULL OR id > $2::uuid)
         ORDER BY id LIMIT $3`,
          [organizationId, after ?? null, pageSize + 1],
        );
        const rows = result.rows.slice(0, pageSize);
        return {
          patients: rows.map(patient),
          nextCursor:
            result.rows.length > pageSize ? (rows.at(-1)?.id ?? null) : null,
        };
      },
    );
  }
}
