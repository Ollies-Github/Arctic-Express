import type { Pair } from "./builder-schema";
import type { Evidence } from "./dataset-builder";

export type Predicate = "gte" | "lte" | "equals" | "contains" | "missing" | "present";
export type Condition = { field: string; operator: Predicate; value: string };
export type Criteria = { logic: "all" | "any"; conditions: Condition[] };

const fields: Record<Pair, Record<string, string>> = {
  county: {
    median_daily_aqi: "EPA · median daily AQI",
    days_aqi_above_100: "EPA · days above AQI 100",
    days_measured: "EPA · measured days",
    prevalence_percent: "CDC · prevalence (%)",
    confidence_low_pct: "CDC · lower confidence limit (%)",
    confidence_high_pct: "CDC · upper confidence limit (%)",
    land_area_km2: "Census · land area (km²)",
  },
  rail: {
    delay_seconds: "Train · delay (seconds)",
    actual_arrival_utc: "Train · actual arrival (UTC)",
    temperature_c: "FMI · temperature (°C)",
    weather_age_minutes: "FMI · time since observation (minutes)",
    observations: "FMI · observations per hour",
  },
  mri: {
    start_seconds: "Scan · window start (seconds)",
    end_seconds: "Scan · window end (seconds)",
    stimulus: "Events · stimulus label",
    overlap_seconds: "Events · overlap (seconds)",
    event_count: "Events · presentation count",
  },
  custom: {
    left_value: "Left source · selected column",
    right_value: "Right source · selected column",
  },
};
export const operators: Record<Predicate, string> = {
  gte: "is at least",
  lte: "is at most",
  equals: "equals",
  contains: "contains text",
  missing: "is missing",
  present: "is present",
};
export function conditionFields(pair: Pair, options: Record<string, string>) {
  return Object.entries(fields[pair]).filter(
    ([field]) =>
      pair !== "county" ||
      ((field !== "median_daily_aqi" || options.exposure === "median") &&
        (field !== "days_aqi_above_100" || options.exposure === "unhealthy") &&
        (field !== "land_area_km2" || options.geography === "on")),
  );
}
export function normalizeCriteria(raw: unknown, pair: Pair): Criteria | undefined {
  if (raw == null) return;
  if (typeof raw !== "object") throw Error("Choose valid row conditions.");
  const c = raw as Partial<Criteria>;
  if (
    !Array.isArray(c.conditions) ||
    c.conditions.length > 6 ||
    !["all", "any"].includes(String(c.logic))
  )
    throw Error("Choose up to six row conditions.");
  if (!c.conditions.length) return;
  const conditions = c.conditions.map((predicate) => {
    if (
      !predicate ||
      !Object.hasOwn(fields[pair], predicate.field) ||
      !Object.hasOwn(operators, predicate.operator)
    )
      throw Error("Select an available source field and comparison.");
    const { field, operator } = predicate;
    const value =
      operator === "missing" || operator === "present"
        ? ""
        : typeof predicate.value === "string"
          ? predicate.value.trim()
          : "";
    if (operator !== "missing" && operator !== "present" && (!value || value.length > 100))
      throw Error("Enter a value for the row condition.");
    if ((operator === "gte" || operator === "lte") && !Number.isFinite(Number(value)))
      throw Error("A numeric comparison needs a number.");
    return { field, operator, value };
  });
  return { logic: c.logic!, conditions };
}
export function matchesCondition(row: Evidence, c: Condition) {
  const value = row.base[c.field] ?? row.extra[c.field];
  const empty = value == null || String(value).trim() === "";
  if (c.operator === "missing") return empty;
  if (c.operator === "present") return !empty;
  if (empty) return false;
  if (c.operator === "equals") return String(value) === c.value;
  if (c.operator === "contains")
    return String(value).toLocaleLowerCase("en").includes(c.value.toLocaleLowerCase("en"));
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  return c.operator === "gte" ? n >= Number(c.value) : n <= Number(c.value);
}
export function meetsCriteria(row: Evidence, c: Criteria) {
  return c.logic === "all"
    ? c.conditions.every((x) => matchesCondition(row, x))
    : c.conditions.some((x) => matchesCondition(row, x));
}
