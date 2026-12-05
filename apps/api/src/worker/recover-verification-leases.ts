import type { Database } from "../database/database";

interface RecoveryCounts {
  requeued: number;
  exhausted: number;
  needs_review: number;
}

export async function recoverVerificationLeases(db: Database) {
  const result = await db.query<RecoveryCounts>(
    "SELECT * FROM app.recover_verification_leases()",
  );
  const row = result.rows[0];
  if (!row) throw new Error("Missing recovery summary");
  return {
    requeued: row.requeued,
    exhausted: row.exhausted,
    needsReview: row.needs_review,
  };
}
