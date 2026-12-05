// Bound each process independently; deployment capacity must include all pools.
export function readPoolLimit(value: string | undefined): number {
  if (value === undefined) return 10;
  if (!/^(?:[1-9]|1[0-9]|20)$/.test(value)) {
    throw new Error("Database pool limit must be an integer between 1 and 20");
  }
  return Number(value);
}
