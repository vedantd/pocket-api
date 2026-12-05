import { BadRequestException, HttpException } from "@nestjs/common";
import { MAX_BULK_VERIFICATIONS } from "./bulk-verification.dto";
import type { BulkVerificationItemDto } from "./bulk-verification.dto";

type Rejection = "INVALID_INPUT" | "NOT_FOUND" | "CONFLICT";

export type BulkItemResult<T> =
  | { idempotencyKey: string; outcome: "ACCEPTED"; verification: T }
  | { idempotencyKey: string; outcome: "REJECTED"; reason: Rejection };

function rejection(error: unknown): Rejection | null {
  if (!(error instanceof HttpException)) return null;
  switch (error.getStatus()) {
    case 400:
      return "INVALID_INPUT";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    default:
      return null;
  }
}

// Each item uses the existing authorized, idempotent submission transaction.
// Bounded sequential execution avoids multiplying DB connections and locks.
// Unknown errors and authorization failures abort the batch; callers can
// safely replay with identical item keys, including already committed items.
export async function submitVerificationBatch<T>(
  items: readonly BulkVerificationItemDto[],
  submit: (item: BulkVerificationItemDto) => Promise<T>,
): Promise<BulkItemResult<T>[]> {
  if (items.length < 1 || items.length > MAX_BULK_VERIFICATIONS) {
    throw new BadRequestException("Invalid batch size");
  }
  const keys = items.map((item) => item.idempotencyKey.toLowerCase());
  if (new Set(keys).size !== keys.length) {
    throw new BadRequestException("Duplicate batch idempotency keys");
  }

  const results: BulkItemResult<T>[] = [];
  for (const item of items) {
    const idempotencyKey = item.idempotencyKey.toLowerCase();
    try {
      const verification = await submit({ ...item, idempotencyKey });
      results.push({ idempotencyKey, outcome: "ACCEPTED", verification });
    } catch (error) {
      const reason = rejection(error);
      if (!reason) throw error;
      results.push({ idempotencyKey, outcome: "REJECTED", reason });
    }
  }
  return results;
}
