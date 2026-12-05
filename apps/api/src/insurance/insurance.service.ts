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
import type { CreateInsurancePolicyDto } from "./insurance.dto";

interface PolicyRow {
  id: string;
  patient_id: string;
  payer_id: string;
  payer_name: string;
  masked_member_id: string;
  masked_group_number: string | null;
  relationship: string;
  priority: number;
  enabled: boolean;
  source_review_required: boolean;
  created_at: Date;
}

// Never retrieve raw member/group identifiers in browser-facing queries.
const fields = `id, patient_id, payer_id, payer_name, relationship, priority, enabled, source_review_required, created_at,
  CASE WHEN length(member_id) > 4 THEN '****' || right(member_id,4) ELSE '****' END AS masked_member_id,
  CASE WHEN group_number IS NULL THEN NULL WHEN length(group_number) > 4 THEN '****' || right(group_number,4)
    ELSE '****' END AS masked_group_number`;

const summary = (row: PolicyRow) => ({
  id: row.id,
  patientId: row.patient_id,
  payerId: row.payer_id,
  payerName: row.payer_name,
  maskedMemberId: row.masked_member_id,
  maskedGroupNumber: row.masked_group_number,
  relationship: row.relationship,
  priority: row.priority,
  enabled: row.enabled,
  ...(row.source_review_required ? { sourceReviewRequired: true } : {}),
  createdAt: row.created_at.toISOString(),
});

async function requirePatient(
  client: PoolClient,
  organizationId: string,
  patientId: string,
): Promise<void> {
  const result = await client.query(
    "SELECT id FROM app.patients WHERE organization_id = $1 AND id = $2",
    [organizationId, patientId],
  );
  if (!result.rowCount) throw new NotFoundException();
}

@Injectable()
export class InsuranceService {
  constructor(
    @Inject(TenantDatabase) private readonly tenant: TenantDatabase,
  ) {}

  async create(
    actorId: string,
    organizationId: string,
    patientId: string,
    input: CreateInsurancePolicyDto,
  ) {
    const subscriber = [
      input.subscriberFirstName,
      input.subscriberLastName,
      input.subscriberDateOfBirth,
    ];
    if (
      input.relationship === "self"
        ? subscriber.some((value) => value != null)
        : subscriber.some((value) => value == null)
    ) {
      throw new BadRequestException();
    }
    const dob = input.subscriberDateOfBirth;
    if (
      dob != null &&
      (dob < "1900-01-01" || dob > new Date().toISOString().slice(0, 10))
    ) {
      throw new BadRequestException();
    }
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        await requirePatient(client, organizationId, patientId);
        const result = await client.query<PolicyRow>(
          `INSERT INTO app.insurance_policies
          (organization_id,patient_id,payer_id,payer_name,member_id,group_number,
           relationship,subscriber_first_name,subscriber_last_name,subscriber_date_of_birth,priority)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11)
          ON CONFLICT (organization_id,patient_id,priority) WHERE enabled DO NOTHING
          RETURNING ${fields}`,
          [
            organizationId,
            patientId,
            input.payerId,
            input.payerName,
            input.memberId,
            input.groupNumber ?? null,
            input.relationship,
            input.subscriberFirstName ?? null,
            input.subscriberLastName ?? null,
            dob ?? null,
            input.priority,
          ],
        );
        const row = result.rows[0];
        if (!row) throw new ConflictException("Policy priority is occupied");
        await recordAudit(client, {
          organizationId,
          actorId,
          action: "INSURANCE_POLICY_CREATED",
          resourceId: row.id,
        });
        return summary(row);
      },
    );
  }

  async disable(
    actorId: string,
    organizationId: string,
    patientId: string,
    policyId: string,
  ) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:write",
      async (client) => {
        const result = await client.query<PolicyRow>(
          `UPDATE app.insurance_policies SET enabled = false
           WHERE organization_id = $1 AND patient_id = $2 AND id = $3 AND enabled
           RETURNING ${fields}`,
          [organizationId, patientId, policyId],
        );
        const row = result.rows[0];
        if (!row) {
          const existing = await client.query<PolicyRow>(
            `SELECT ${fields} FROM app.insurance_policies
             WHERE organization_id = $1 AND patient_id = $2 AND id = $3`,
            [organizationId, patientId, policyId],
          );
          const disabled = existing.rows[0];
          if (!disabled) throw new NotFoundException();
          return summary(disabled);
        }
        await recordAudit(client, {
          organizationId,
          actorId,
          action: "INSURANCE_POLICY_DISABLED",
          resourceId: policyId,
        });
        return summary(row);
      },
    );
  }

  async history(
    actorId: string,
    organizationId: string,
    patientId: string,
    after?: string,
  ) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        await requirePatient(client, organizationId, patientId);
        const result = await client.query<PolicyRow>(
          `SELECT ${fields} FROM app.insurance_policies
           WHERE organization_id = $1 AND patient_id = $2
             AND ($3::uuid IS NULL OR id > $3::uuid)
           ORDER BY id LIMIT 51`,
          [organizationId, patientId, after ?? null],
        );
        const rows = result.rows.slice(0, 50);
        return {
          policies: rows.map(summary),
          nextCursor:
            result.rows.length > 50 ? (rows.at(-1)?.id ?? null) : null,
        };
      },
    );
  }

  async list(actorId: string, organizationId: string, patientId: string) {
    return this.tenant.run(
      actorId,
      organizationId,
      "clinic:read",
      async (client) => {
        await requirePatient(client, organizationId, patientId);
        const result = await client.query<PolicyRow>(
          `SELECT ${fields} FROM app.insurance_policies
           WHERE organization_id = $1 AND patient_id = $2 AND enabled
           ORDER BY priority`,
          [organizationId, patientId],
        );
        return { policies: result.rows.map(summary) };
      },
    );
  }
}
