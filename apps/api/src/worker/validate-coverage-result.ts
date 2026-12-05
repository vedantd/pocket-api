import type { CoverageProviderResult } from "./coverage-provider";

type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fields(value: RecordValue, names: string[]): boolean {
  return (
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  );
}

function date(value: unknown): value is string | null {
  if (value === null) return true;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1900-01-01" ||
    value > "9998-12-31"
  ) {
    return false;
  }
  const parsed = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

// An invalid normalized result is not proof of rejection or inactive coverage.
// Never include the input values in errors or logs.
export function validateCoverageResult(
  value: unknown,
  expectedProvider: "MOCK" | "STEDI",
): CoverageProviderResult {
  const uncertain = { kind: "UNCERTAIN" } as const;
  if (!record(value)) return uncertain;
  if (value.kind === "REJECTED" && fields(value, ["kind"])) {
    return { kind: "REJECTED" };
  }
  if (value.kind !== "EVIDENCE" || !fields(value, ["kind", "evidence"])) {
    return uncertain;
  }
  const e = value.evidence;
  if (
    !record(e) ||
    !fields(e, [
      "coverage",
      "provider",
      "providerReference",
      "effectiveDate",
      "terminationDate",
    ]) ||
    !(
      e.coverage === "ACTIVE" ||
      e.coverage === "INACTIVE" ||
      e.coverage === "UNKNOWN"
    ) ||
    e.provider !== expectedProvider ||
    !(
      e.providerReference === null ||
      (typeof e.providerReference === "string" &&
        e.providerReference === e.providerReference.trim() &&
        /^[A-Za-z0-9._:-]{1,160}$/.test(e.providerReference))
    ) ||
    !date(e.effectiveDate) ||
    !date(e.terminationDate) ||
    (e.effectiveDate !== null &&
      e.terminationDate !== null &&
      e.effectiveDate > e.terminationDate)
  ) {
    return uncertain;
  }
  return {
    kind: "EVIDENCE",
    evidence: {
      coverage: e.coverage,
      provider: expectedProvider,
      providerReference: e.providerReference,
      effectiveDate: e.effectiveDate,
      terminationDate: e.terminationDate,
    },
  };
}
