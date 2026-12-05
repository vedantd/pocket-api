// Canonical UTC text preserves source precision without rounding through
// JavaScript milliseconds or PostgreSQL microseconds.
export function canonicalSourceRevision(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!match) return null;
  const [, day, hour, minute, second, fraction, zone] = match;
  if (!day || !hour || !minute || !second || !zone) return null;
  if (
    day < "1900-01-01" ||
    day > "9998-12-31" ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59 ||
    zone === "-00:00"
  ) {
    return null;
  }
  if (
    zone !== "Z" &&
    (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59)
  ) {
    return null;
  }
  const calendar = new Date(day + "T00:00:00Z");
  if (
    !Number.isFinite(calendar.getTime()) ||
    calendar.toISOString().slice(0, 10) !== day
  ) {
    return null;
  }
  const instant = new Date(
    day + "T" + hour + ":" + minute + ":" + second + zone,
  );
  if (!Number.isFinite(instant.getTime())) return null;
  const utc = instant.toISOString().slice(0, 19);
  if (utc < "1900-01-01" || utc > "9998-12-31T23:59:59") return null;
  return utc + "." + (fraction ?? "").padEnd(9, "0") + "Z";
}

export type SourceRevisionDecision =
  | "FIRST"
  | "REPLAY"
  | "ADVANCE_UNCHANGED"
  | "STALE"
  | "REVISION_CONFLICT"
  | "CHANGED_REQUIRES_REVIEW"
  | "INVALID_REVISION";

// Compare under the same database lock as the local resource. A newer source
// revision is not permission to overwrite a changed clinical record.
export function classifySourceRevision(
  previous: string | null,
  incoming: string,
  sameClinicalContent: boolean,
): SourceRevisionDecision {
  const next = canonicalSourceRevision(incoming);
  if (!next) return "INVALID_REVISION";
  if (previous === null) return "FIRST";
  const prior = canonicalSourceRevision(previous);
  if (!prior) return "INVALID_REVISION";
  if (next < prior) return "STALE";
  if (next === prior) {
    return sameClinicalContent ? "REPLAY" : "REVISION_CONFLICT";
  }
  return sameClinicalContent ? "ADVANCE_UNCHANGED" : "CHANGED_REQUIRES_REVIEW";
}
