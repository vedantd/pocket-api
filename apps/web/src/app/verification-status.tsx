import { statusLabel } from "../lib/verifications";
import type { Check } from "../lib/verifications";

// Use the same execution-first status mapping everywhere. An active coverage
// value must never visually override an unfinished or failed execution.
export function VerificationStatus({
  check,
}: {
  check: Pick<Check, "executionState" | "coverageState">;
}) {
  return (
    <span
      className="check-status"
      data-state={
        check.executionState === "COMPLETED"
          ? check.coverageState
          : check.executionState
      }
    >
      {statusLabel(check)}
    </span>
  );
}
