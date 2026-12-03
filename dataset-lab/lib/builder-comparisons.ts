import type { Pair, Comparison } from "./builder-schema";
import type { Evidence } from "./dataset-builder";
const metrics: Record<Pair, readonly [string, string][]> = {
  county: [
    ["prevalence_percent", "Prevalence (percentage points for a difference)"],
    ["median_daily_aqi", "Median daily AQI"],
    ["days_aqi_above_100", "Days above AQI 100"],
    ["land_area_km2", "Land area (km²)"],
  ],
  rail: [
    ["delay_seconds", "Arrival delay (seconds)"],
    ["temperature_c", "Temperature (°C)"],
  ],
  mri: [
    ["overlap_seconds", "Stimulus overlap (seconds)"],
    ["event_count", "Number of presentations"],
  ],
  custom: [
    ["left_value", "Numeric left value"],
    ["right_value", "Numeric right value"],
  ],
};
function numberValue(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (
    typeof value !== "string" ||
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())
  )
    return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export function metricValue(row: Evidence, key: string) {
  return numberValue(row.base[key] ?? row.extra[key]);
}
export function metricOptions(pair: Pair, row: Evidence) {
  return row.matched ? metrics[pair].filter(([key]) => metricValue(row, key) !== null) : [];
}
function group(pair: Pair, row: Evidence) {
  return pair === "county" ? String(row.base.county).split(", ").at(-1) : pair;
}
export function referencesFor(pair: Pair, row: Evidence, rows: Evidence[], field: string) {
  return rows.filter(
    (other) =>
      other.id !== row.id &&
      other.matched &&
      group(pair, row) === group(pair, other) &&
      metricValue(other, field) !== null,
  );
}
export function comparisonCount(pair: Pair, rows: Evidence[]) {
  const buckets = new Map<string, number>();
  for (const row of rows)
    for (const [field] of metricOptions(pair, row)) {
      const k = group(pair, row) + "/" + field;
      buckets.set(k, (buckets.get(k) || 0) + 1);
    }
  return Array.from(buckets.values()).reduce((v, n) => v + (n * (n - 1)) / 2, 0);
}
export function compareRows(pair: Pair, row: Evidence, other: Evidence | undefined, c: Comparison) {
  if (
    !other ||
    other.id === row.id ||
    !row.matched ||
    !other.matched ||
    group(pair, row) !== group(pair, other) ||
    !metricOptions(pair, row).some(([field]) => field === c.field)
  )
    return null;
  const value = metricValue(row, c.field),
    baseline = metricValue(other, c.field);
  if (
    value === null ||
    baseline === null ||
    (c.operation === "ratio" &&
      (baseline === 0 || ["temperature_c", "delay_seconds"].includes(c.field)))
  )
    return null;
  const result = c.operation === "ratio" ? value / baseline : value - baseline;
  if (!Number.isFinite(result)) return null;
  return {
    field: c.field,
    operation: c.operation,
    reference_id: other.id,
    reference_name: other.name,
    reference_sources: other.references,
    value,
    reference_value: baseline,
    result: Number(result.toFixed(7)),
  };
}
