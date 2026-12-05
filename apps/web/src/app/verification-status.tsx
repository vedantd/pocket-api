import { statusLabel } from "../lib/verifications";

// Use the same execution-first status mapping everywhere. An active coverage
// value must never visually override an unfinished or failed execution.
export function VerificationStatus({
  check,
}: {
  check: Parameters<typeof statusLabel>[0];
}) {
  return (
    <span
      className="check-status"
      data-state={
        check.executionState === "COMPLETED"
          ? check.contextCurrent === false
            ? "UNKNOWN"
            : check.coverageState
          : check.executionState
      }
    >
      {statusLabel(check)}
    </span>
  );
}
