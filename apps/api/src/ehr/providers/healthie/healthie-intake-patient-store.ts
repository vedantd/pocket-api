import { ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { TenantDatabase } from "../../../database/tenant-database";
import type { HealthieIntakePatientInput } from "./healthie.client";
import type { HealthieConnectionScope } from "./healthie-context";

interface DispatchRow {
  operation_id: string;
  patient_revision: number;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  state: "RESERVED" | "NEEDS_RECONCILIATION" | "CONFIRMED";
  external_patient_id: string | null;
}

type Reservation =
  | { kind: "LINKED"; externalPatientId: string }
  | {
      kind: "DISPATCH" | "RECONCILE";
      input: HealthieIntakePatientInput;
    };

const fields =
  "operation_id,patient_revision,first_name,last_name,to_char(date_of_birth,'YYYY-MM-DD') AS date_of_birth,state,external_patient_id";

function toInput(row: DispatchRow): HealthieIntakePatientInput {
  return {
    operationId: row.operation_id,
    firstName: row.first_name,
    ...(row.last_name === "Demo" ? {} : { lastName: row.last_name }),
    dateOfBirth: row.date_of_birth,
  };
}

export class HealthieIntakePatientStore {
  constructor(
    private readonly tenant: TenantDatabase,
    private readonly stedi = false,
  ) {}

  private async lockScope(
    c: PoolClient,
    org: string,
    scope: HealthieConnectionScope,
  ): Promise<void> {
    // Use the same connection lock as the inbound importer. Do not keep
    // this lock or a database transaction open while calling Healthie.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "ehr-import:" + scope.connectionId,
    ]);
    const result = await c.query(
      `SELECT connection_id FROM app.ehr_connection_configurations
       WHERE organization_id = $1 AND connection_id = $2
         AND external_organization_id = $3 AND credential_reference = $4
         AND provider = 'healthie' AND environment = 'sandbox'`,
      [
        org,
        scope.connectionId,
        scope.externalOrganizationId,
        scope.credentialReference,
      ],
    );
    if (result.rowCount !== 1) throw new NotFoundException();
  }

  async reserve(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    patientId: string,
  ): Promise<Reservation> {
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const patient = await c.query<{
        first_name: string;
        last_name: string;
        revision: number;
        date_of_birth: string;
        source_review_required: boolean;
      }>(
        `SELECT first_name,last_name,revision,
                to_char(date_of_birth,'YYYY-MM-DD') AS date_of_birth,
                source_review_required
         FROM app.patients WHERE organization_id = $1 AND id = $2
         FOR NO KEY UPDATE`,
        [org, patientId],
      );
      const local = patient.rows[0];
      if (!local) throw new NotFoundException();
      const link = await c.query<{ external_id: string }>(
        `SELECT external_id FROM app.ehr_resource_links
         WHERE organization_id = $1 AND connection_id = $2
           AND patient_id = $3 AND resource_type = 'Patient'`,
        [org, scope.connectionId, patientId],
      );
      const existing = await c.query<DispatchRow>(
        `SELECT ${fields} FROM app.ehr_intake_patient_dispatches
         WHERE organization_id = $1 AND connection_id = $2 AND patient_id = $3
         FOR UPDATE`,
        [org, scope.connectionId, patientId],
      );
      const prior = existing.rows[0];
      const allowed = this.stedi
        ? local.first_name === "Jane" &&
          local.last_name === "Doe" &&
          local.date_of_birth === "1971-01-01"
        : local.last_name === "Demo";
      if (!allowed)
        throw new ConflictException("Intake identity requires review");
      if (prior) {
        if (prior.state === "CONFIRMED") {
          if (prior.external_patient_id !== link.rows[0]?.external_id) {
            throw new ConflictException("Intake identity requires review");
          }
          return {
            kind: "LINKED",
            externalPatientId: prior.external_patient_id,
          };
        }
        // Even if an inbound link appeared, reconcile the original marker.
        // Never authorize a second remote mutation for this patient.
        return { kind: "RECONCILE", input: toInput(prior) };
      }
      if (link.rows[0]) {
        return { kind: "LINKED", externalPatientId: link.rows[0].external_id };
      }
      if (
        !/^[A-Za-z]{1,40}$/.test(local.first_name) ||
        local.source_review_required
      ) {
        throw new ConflictException(
          "Only approved synthetic intake is supported",
        );
      }
      const inserted = await c.query<DispatchRow>(
        `INSERT INTO app.ehr_intake_patient_dispatches
           (organization_id,connection_id,patient_id,actor_id,patient_revision,
            first_name,last_name,date_of_birth)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date)
         RETURNING ${fields}`,
        [
          org,
          scope.connectionId,
          patientId,
          actor,
          local.revision,
          local.first_name,
          local.last_name,
          local.date_of_birth,
        ],
      );
      const row = inserted.rows[0];
      if (!row) throw new Error("Intake reservation not persisted");
      return { kind: "DISPATCH", input: toInput(row) };
    });
  }

  async markReview(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    operationId: string,
  ): Promise<void> {
    await this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      await c.query(
        `UPDATE app.ehr_intake_patient_dispatches
         SET state = 'NEEDS_RECONCILIATION'
         WHERE organization_id = $1 AND connection_id = $2
           AND operation_id = $3 AND state = 'RESERVED'`,
        [org, scope.connectionId, operationId],
      );
    });
  }

  async confirm(
    actor: string,
    org: string,
    scope: HealthieConnectionScope,
    operationId: string,
    externalPatientId: string,
  ): Promise<boolean> {
    if (!/^[A-Za-z0-9.-]{1,64}$/.test(externalPatientId)) return false;
    return this.tenant.run(actor, org, "clinic:write", async (c) => {
      await this.lockScope(c, org, scope);
      const dispatch = await c.query<DispatchRow & { patient_id: string }>(
        `SELECT patient_id,${fields} FROM app.ehr_intake_patient_dispatches
         WHERE organization_id = $1 AND connection_id = $2
           AND operation_id = $3 FOR UPDATE`,
        [org, scope.connectionId, operationId],
      );
      const row = dispatch.rows[0];
      if (!row) throw new NotFoundException();
      if (row.state === "CONFIRMED") {
        return row.external_patient_id === externalPatientId;
      }
      const patient = await c.query<{
        revision: number;
        source_review_required: boolean;
      }>(
        `SELECT revision,source_review_required FROM app.patients
         WHERE organization_id = $1 AND id = $2 FOR NO KEY UPDATE`,
        [org, row.patient_id],
      );
      const local = patient.rows[0];
      if (
        !local ||
        local.revision !== row.patient_revision ||
        local.source_review_required
      ) {
        return false;
      }
      // Never overwrite a competing inbound mapping or a different patient.
      await c.query(
        `INSERT INTO app.ehr_resource_links
           (organization_id,connection_id,resource_type,external_id,patient_id)
         VALUES ($1,$2,'Patient',$3,$4) ON CONFLICT DO NOTHING`,
        [org, scope.connectionId, externalPatientId, row.patient_id],
      );
      const linked = await c.query(
        `SELECT external_id FROM app.ehr_resource_links
         WHERE organization_id = $1 AND connection_id = $2
           AND resource_type = 'Patient' AND external_id = $3 AND patient_id = $4`,
        [org, scope.connectionId, externalPatientId, row.patient_id],
      );
      if (linked.rowCount !== 1) return false;
      await c.query(
        `UPDATE app.ehr_intake_patient_dispatches
         SET state = 'CONFIRMED',external_patient_id = $4,
             confirmed_at = clock_timestamp()
         WHERE organization_id = $1 AND connection_id = $2 AND operation_id = $3`,
        [org, scope.connectionId, operationId, externalPatientId],
      );
      return true;
    });
  }
}
