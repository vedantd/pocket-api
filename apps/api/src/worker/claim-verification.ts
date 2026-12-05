import type { Database } from "../database/database";

export interface VerificationClaim {
  organizationId: string;
  verificationId: string;
  leaseToken: string;
  leaseExpiresAt: Date;
  attemptCount: number;
  schemaVersion: number;
  snapshot: unknown;
}

interface ClaimRow {
  organization_id: string;
  verification_id: string;
  lease_token: string;
  lease_expires_at: Date;
  attempt_count: number;
  schema_version: number;
  snapshot: unknown;
}

// Autocommit releases the claim transaction before any provider I/O.
// Snapshot is untrusted until runtime schema validation at the worker boundary.
export async function claimVerification(
  db: Database,
): Promise<VerificationClaim | null> {
  const result = await db.query<ClaimRow>(
    "SELECT * FROM app.claim_verification()",
  );
  const row = result.rows[0];
  return row
    ? {
        organizationId: row.organization_id,
        verificationId: row.verification_id,
        leaseToken: row.lease_token,
        leaseExpiresAt: row.lease_expires_at,
        attemptCount: row.attempt_count,
        schemaVersion: row.schema_version,
        snapshot: row.snapshot,
      }
    : null;
}
