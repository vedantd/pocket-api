// Quote every field, normalize embedded control characters, and neutralize
// spreadsheet formula prefixes (including those after leading whitespace).
// A CSV export is a report, not a lossless source-data serialization.
export function csvCell(value: string | number | null): string {
  const clean = Array.from(String(value ?? ""), (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? " " : character;
  }).join("");
  const safe = /^\s*[=+@-]/u.test(clean) ? "'" + clean : clean;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function verificationCsv(
  rows: readonly (readonly (string | number | null)[])[],
): string {
  const header = [
    "check_id",
    "parent_check_id",
    "current_patient_name",
    "masked_member_id",
    "payer",
    "location",
    "kind",
    "priority",
    "execution_state",
    "coverage_state",
    "service_date",
    "service_type",
    "submitted_patient_revision",
    "current_patient_revision",
    "requested_at_utc",
    "finished_at_utc",
    "failure_code",
    "local_context_at_export",
  ];
  return (
    [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") +
    "\r\n"
  );
}
