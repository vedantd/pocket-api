const metrics = [
  "COPAY",
  "COINSURANCE",
  "DEDUCTIBLE",
  "OUT_OF_POCKET",
  "VISIT_LIMIT",
] as const;
const networks = ["IN_NETWORK", "OUT_OF_NETWORK", "UNKNOWN"] as const;
const levels = ["INDIVIDUAL", "FAMILY", "UNKNOWN"] as const;
const periods = [
  "PER_VISIT",
  "CALENDAR_YEAR",
  "PLAN_YEAR",
  "LIFETIME",
  "UNKNOWN",
] as const;

type BenefitItem = {
  metric: (typeof metrics)[number];
  network: (typeof networks)[number];
  coverageLevel: (typeof levels)[number];
  period: (typeof periods)[number];
  total: number | null;
  remaining: number | null;
};

function member<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return typeof value === "string" && allowed.some((v) => v === value);
}

function quantity(value: unknown, max: number): value is number | null {
  return (
    value === null ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= max)
  );
}

// Mirrors the persisted evidence contract: unknown values stay null and
// duplicate or conflicting scopes fail closed. No raw payer text survives.
export function validateBenefitItems(
  value: unknown,
  coverage: "ACTIVE" | "INACTIVE" | "UNKNOWN",
): BenefitItem[] | null {
  if (
    !Array.isArray(value) ||
    value.length > 40 ||
    coverage === "UNKNOWN" ||
    (coverage === "ACTIVE" && value.length === 0) ||
    (coverage === "INACTIVE" && value.length !== 0)
  ) {
    return null;
  }
  const items: BenefitItem[] = [];
  const seen = new Set<string>();
  const keys = [
    "metric",
    "network",
    "coverageLevel",
    "period",
    "total",
    "remaining",
  ];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return null;
    }
    const item = raw as Record<string, unknown>;
    if (
      Object.keys(item).length !== keys.length ||
      !keys.every((key) => Object.hasOwn(item, key)) ||
      !member(item.metric, metrics) ||
      !member(item.network, networks) ||
      !member(item.coverageLevel, levels) ||
      !member(item.period, periods)
    ) {
      return null;
    }
    const max =
      item.metric === "COINSURANCE"
        ? 10_000
        : item.metric === "VISIT_LIMIT"
          ? 100_000
          : 100_000_000;
    if (
      !quantity(item.total, max) ||
      !quantity(item.remaining, max) ||
      (item.total === null && item.remaining === null) ||
      (item.total !== null &&
        item.remaining !== null &&
        item.remaining > item.total) ||
      ((item.metric === "COINSURANCE" || item.metric === "COPAY") &&
        (item.total === null || item.remaining !== null))
    ) {
      return null;
    }
    const scope = JSON.stringify([
      item.metric,
      item.network,
      item.coverageLevel,
      item.period,
    ]);
    if (seen.has(scope)) return null;
    seen.add(scope);
    items.push({
      metric: item.metric,
      network: item.network,
      coverageLevel: item.coverageLevel,
      period: item.period,
      total: item.total,
      remaining: item.remaining,
    });
  }
  return items;
}
