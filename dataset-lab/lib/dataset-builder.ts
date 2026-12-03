import { meetsCriteria } from "./cohort-rules";
import { comparisonCount, compareRows } from "./builder-comparisons";
import frozen from "./recipe-inputs-v1.json";
import events from "./stimuli-v1.json";
import sourceUrls from "./sources.json";
import { readTable } from "./builder-csv";
import {
  measures,
  normalize,
  pairNames,
  type Recipe,
  type Pair,
  type Answer,
} from "./builder-schema";

type Cell = string | number | boolean | null;
type Columns = Record<string, Cell>;
type Source = { name: string; url: string };
export type Evidence = {
  id: string;
  name: string;
  matched: boolean;
  reason: string;
  base: Columns;
  extra: Columns;
  references: string[];
  prompts: [string, string, string, string];
};
type Candidates = {
  rows: Evidence[];
  input: number;
  sources: Source[];
  method: string;
  caveat: string;
};
export type Build = Candidates & {
  included: Evidence[];
  matchedCount: number;
  gaps: number;
  reviewed: number;
  questionCount: number;
  comparisons: number;
  beforeConditions: number;
  recipe: Recipe;
};
const epaUrl = "https://aqs.epa.gov/aqsweb/airdata/daily_aqi_by_county_2022.zip";
const censusUrl =
  "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2022_Gazetteer/2022_Gaz_counties_national.zip";
const weatherUrl =
  "https://fmi.b2share.csc.fi/api/records/wx7z0-e3x36/files/Rovaniemi_202512.dat/content";
const railUrl = "https://www.digitraffic.fi/en/railway-traffic/";
const epa = frozen.epa as [string, string, number, number, number][];
const health = new Map(
  (frozen.cdc as [string, string, number, number, number][]).map((r) => [r[0] + "-" + r[1], r]),
);
const geo = new Map((frozen.geo as [string, number, number, number][]).map((r) => [r[0], r]));
const hours = new Map((frozen.hourly as [string, number, number][]).map((r) => [r[0], r]));
export const states = Array.from(new Set(epa.map((r) => r[1].split(", ").at(-1)!))).sort();
const multiple = (reason: string) => (reason.length ? reason : "Matched");
function county(recipe: Recipe): Candidates {
  const o = recipe.options,
    geography = o.geography === "on";
  const cdcUrl =
    "https://data.cdc.gov/resource/fu4u-a9bh.json?year=2022&datavaluetypeid=CrdPrv&measureid=" +
    o.measure;
  const title = measures.find(([id]) => id === o.measure)![1].toLowerCase();
  const sources = [
    { name: "EPA · daily AQI", url: epaUrl },
    { name: "CDC PLACES · " + title, url: cdcUrl + "&%24limit=5000" },
  ];
  if (geography) sources.push({ name: "US Census · county geography", url: censusUrl });
  const rows: Evidence[] = [];
  if (o.period === "2022")
    for (const [id, name, days, median, unhealthy] of epa) {
      if (days < Number(o.coverage) || (o.state && !name.endsWith(", " + o.state))) continue;
      const c = health.get(id + "-" + o.measure),
        g = geo.get(id);
      const missing = [
        !c && "CDC estimate unavailable",
        geography && !g && "Census county code unavailable",
      ]
        .filter(Boolean)
        .join(" and ");
      const base: Columns = {
        county_fips: id,
        county: name,
        year: 2022,
        [o.exposure === "median" ? "median_daily_aqi" : "days_aqi_above_100"]:
          o.exposure === "median" ? median : unhealthy,
        measure: o.measure,
        prevalence_percent: c?.[2] ?? null,
      };
      const extra: Columns = {
        days_measured: days,
        confidence_low_pct: c?.[3] ?? null,
        confidence_high_pct: c?.[4] ?? null,
      };
      if (geography) {
        base.land_area_km2 = g ? g[1] / 1e6 : null;
        base.interior_latitude = g?.[2] ?? null;
        base.interior_longitude = g?.[3] ?? null;
      }
      const who = name + " (" + id + ")",
        refs = [epaUrl, cdcUrl + "&locationid=" + id];
      if (geography) refs.push(censusUrl);
      rows.push({
        id,
        name: who,
        matched: !missing,
        reason: multiple(missing),
        base,
        extra,
        references: refs,
        prompts: [
          missing
            ? "Should " + who + " stay in the " + title + " edition with this gap: " + missing + "?"
            : "Keep " + who + " in the " + title + " edition with " + days + " measured days?",
          c
            ? "Include the " +
              c[3] +
              "–" +
              c[4] +
              "% confidence limits behind the " +
              title +
              " estimate for " +
              who +
              "?"
            : "Include EPA coverage fields for " +
              who +
              " even though its " +
              title +
              " estimate is missing?",
          "Does the evidence for " +
            title +
            " in " +
            who +
            " pass your review, or does it need a second look?",
          "What should a colleague know about using " +
            who +
            " for " +
            title +
            " with " +
            days +
            " days of monitoring?",
        ],
      });
    }
  return {
    rows,
    input: epa.length,
    sources,
    method:
      "Exact county FIPS and reporting year" + (geography ? ", then 2022 Census GEOID." : "."),
    caveat:
      o.period !== "2022"
        ? "The paired health release covers reporting year 2022. It cannot verify " +
          o.period +
          " at the requested time resolution."
        : "County estimates describe groups. Age, smoking and access to care can differ across counties. A matched row cannot establish an individual health effect.",
  };
}
function rail(recipe: Recipe): Candidates {
  const o = recipe.options,
    rows: Evidence[] = [];
  for (const [id, actual, delay, url] of frozen.train as [string, string, number, string][]) {
    const stamp = o.clock === "service" ? id : actual;
    if (o.period !== "all" && !stamp.startsWith(o.period)) continue;
    const end = actual.slice(0, 13) + ":00:00Z",
      observation = hours.get(end);
    const age = (Date.parse(actual) - Date.parse(end)) / 60000;
    let reason = "";
    if (!observation) reason = "No observation in the frozen weather release";
    else if (age > Number(o.age)) reason = "The last weather hour is too old";
    else if (observation[2] < Number(o.samples)) reason = "Too few observations in the hour";
    const name = "Train 265 · " + id;
    const base: Columns = {
      departure_date: id,
      actual_arrival_utc: actual,
      delay_seconds: delay,
      temperature_c: reason ? null : observation![1],
    };
    const extra: Columns = {
      sensor_id: "69812",
      station: "ROI",
      weather_hour_end: observation ? end : null,
      weather_age_minutes: Math.round(age * 100) / 100,
      observations: observation?.[2] ?? null,
    };
    rows.push({
      id,
      name,
      matched: !reason,
      reason: multiple(reason),
      base,
      extra,
      references: [url, weatherUrl],
      prompts: [
        reason
          ? "Keep the " + id + " departure with a missing temperature? " + reason + "."
          : "Keep the " +
            id +
            " departure with a " +
            age.toFixed(1) +
            "-minute-old weather observation?",
        "Include the sensor, hour and observation count alongside train 265 on " + id + "?",
        "Does the station-to-sensor match for the " + id + " departure pass review?",
        "What should the next analyst know about the arrival on " +
          actual.slice(0, 16).replace("T", " ") +
          " UTC?",
      ],
    });
  }
  return {
    rows,
    input: frozen.train.length,
    sources: [
      { name: "Fintraffic · train 265", url: railUrl },
      { name: "FMI · Rovaniemi weather", url: weatherUrl },
    ],
    method: "Station ROI to weather sensor 69812, then the last completed UTC hour.",
    caveat:
      "The sensor is 1.25 km from the station. The December 31 departure arrived in January, beyond the weather release. Future readings never fill a gap.",
  };
}
function mri(recipe: Recipe): Candidates {
  const o = recipe.options,
    rows: Evidence[] = [];
  const selected = (events as [number, number, string][]).filter(
    (e) => o.stimulus === "all" || e[2] === o.stimulus,
  );
  if (o.period === "relative")
    for (let i = 0; i < 121; i++) {
      const start = i * 2.5,
        end = start + 2.5;
      const overlap = selected
        .map(([onset, duration, stimulus]) => ({
          onset,
          stimulus,
          seconds: Math.max(0, Math.min(end, onset + duration) - Math.max(start, onset)),
        }))
        .filter((e) => e.seconds > 0);
      const total = overlap.reduce((a, e) => a + e.seconds, 0),
        matched = total > 0 && total >= Number(o.overlap);
      const id = "vol-" + String(i + 1).padStart(3, "0"),
        label = Array.from(new Set(overlap.map((e) => e.stimulus))).join(", ");
      const reason = matched
        ? "Matched"
        : total > 0
          ? "Below the overlap threshold"
          : "No selected stimulus in this window";
      rows.push({
        id,
        name: id + " · " + start + "–" + end + " s",
        matched,
        reason,
        base: {
          volume: id,
          participant: "sub-1",
          run: "01",
          start_seconds: start,
          end_seconds: end,
          stimulus: matched ? label : null,
        },
        extra: {
          overlap_seconds: total,
          event_onsets: overlap.map((e) => e.onset).join("|"),
          event_count: overlap.length,
        },
        references: [sourceUrls.fmri[1], sourceUrls.fmri[2], sourceUrls.fmri[3]],
        prompts: [
          "Keep " +
            id +
            " for " +
            o.stimulus +
            " at " +
            start +
            "–" +
            end +
            " s with " +
            total +
            " s of overlap?",
          "Attach the original stimulus onsets for " + id + " in the " + o.stimulus + " edition?",
          "Does the experimental annotation for " +
            id +
            " under the " +
            o.stimulus +
            " rule pass review?",
          "What should a researcher know about " +
            id +
            " before reusing its " +
            o.stimulus +
            " label?",
        ],
      });
    }
  return {
    rows,
    input: 121,
    sources: [
      { name: "OpenNeuro · event annotations", url: sourceUrls.fmri[1] },
      { name: "OpenNeuro · scan clock", url: sourceUrls.fmri[2] },
      { name: "OpenNeuro · source volume", url: sourceUrls.fmri[3] },
    ],
    method:
      "Overlap a 2.5-second scan window with a stimulus interval from the same participant and run.",
    caveat:
      o.period === "relative"
        ? "Window labels describe experimental stimuli. Run order can predict the label without learning brain activity. Evaluate on separate runs."
        : "The scan acquisition date is undocumented here. Publication dates cannot verify acquisition in " +
          o.period +
          ".",
  };
}
function custom(recipe: Recipe): Candidates {
  const [left, right] = recipe.external!;
  const pair = [left, right].map((t) => {
    const p = readTable(t.csv),
      key = p.header.indexOf(t.key),
      field = p.header.indexOf(t.field);
    if (key < 0 || field < 0) throw Error("Select columns that exist in each CSV.");
    return { ...p, key, field };
  });
  const clean = (v: string) =>
    recipe.options.normalization === "exact"
      ? v
      : recipe.options.normalization === "trim"
        ? v.trim()
        : v.trim().toLowerCase();
  const rightRows = new Map<string, string[]>(),
    ambiguous = new Set<string>();
  for (const row of pair[1].rows) {
    const k = clean(row[pair[1].key]);
    if (!k) continue;
    if (rightRows.has(k)) ambiguous.add(k);
    else rightRows.set(k, row);
  }
  const sources = [
    { name: "Left CSV · " + new URL(left.url).hostname, url: left.url },
    { name: "Right CSV · " + new URL(right.url).hostname, url: right.url },
  ];
  const rows = pair[0].rows.map((row, i): Evidence => {
    const leftKey = row[pair[0].key],
      k = clean(leftKey),
      other = rightRows.get(k);
    const reason = !k
      ? "Blank left key"
      : ambiguous.has(k)
        ? "Multiple right rows share this key"
        : !other
          ? "No matching right key"
          : "";
    const id = "row-" + String(i + 1),
      name = id + " · " + (leftKey || "empty key");
    return {
      id,
      name,
      matched: !reason,
      reason: multiple(reason),
      base: {
        left_row: i + 1,
        key: leftKey,
        left_value: row[pair[0].field],
        right_value: reason ? null : other![pair[1].field],
      },
      extra: {
        left_key_column: left.key,
        right_key_column: right.key,
        matched_right_key: reason ? null : other![pair[1].key],
        left_value_column: left.field,
        right_value_column: right.field,
      },
      references: [left.url, right.url],
      prompts: [
        "Keep " +
          name +
          " when joining " +
          left.key +
          " to " +
          right.key +
          "? " +
          multiple(reason) +
          ".",
        "Preserve the two original key fields for " + name + "?",
        "Does the " + left.field + " and " + right.field + " pairing for " + name + " pass review?",
        "What should someone know about the source evidence for " + name + "?",
      ],
    };
  });
  return {
    rows,
    input: rows.length,
    sources,
    method:
      "Left CSV " +
      left.key +
      " to right CSV " +
      right.key +
      " using " +
      recipe.options.normalization +
      " text comparison.",
    caveat:
      "Source links are supplied by the uploader. Duplicate right keys remain unresolved. Check that the units, dates and permissions in both files agree.",
  };
}
const builders: Record<Pair, (r: Recipe) => Candidates> = { county, rail, mri, custom };
function useRow(r: Evidence, answer: Answer | undefined, recipe: Recipe) {
  return answer?.include ?? (r.matched || recipe.options.missing === "keep");
}
export function buildEdition(raw: unknown): Build {
  const recipe = normalize(raw),
    base = builders[recipe.pair](recipe);
  const criteria = recipe.criteria;
  const evidence = criteria
    ? { ...base, rows: base.rows.filter((row) => meetsCriteria(row, criteria)) }
    : base;
  const included = evidence.rows.filter((r) => useRow(r, recipe.answers[r.id], recipe));
  const assessed = evidence.rows.filter((r) => Boolean(recipe.answers[r.id]?.review)).length;
  return {
    ...evidence,
    recipe,
    included,
    beforeConditions: base.rows.length,
    matchedCount: evidence.rows.filter((r) => r.matched).length,
    comparisons: comparisonCount(recipe.pair, evidence.rows),
    gaps: evidence.rows.filter((r) => !r.matched).length,
    reviewed: assessed,
    questionCount: new Set(evidence.rows.flatMap((r) => r.prompts)).size,
  };
}
export function qualityNote(b: Build) {
  const purpose = b.recipe.options.purpose;
  if (purpose === "model")
    return "For model evaluation, hold out independent places, times or runs and check when each feature was available. This edition supplies observations and does not establish model accuracy.";
  if (purpose === "cause")
    return "For causal work, identify a plausible confounder and an independent comparison group. A join alone cannot identify a causal effect.";
  return "Record which observations the join misses before interpreting the group summary.";
}
export async function digest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
export async function serialize(b: Build): Promise<{ body: string; sha: string; bytes: number }> {
  const { recipe } = b;
  const sources = await Promise.all(
    b.sources.map(async (s, i) => ({
      ...s,
      ...(recipe.external
        ? {
            input_sha256: await digest(recipe.external[i].csv),
            key: recipe.external[i].key,
            column: recipe.external[i].field,
          }
        : {}),
    })),
  );
  const index = new Map(b.rows.map((row) => [row.id, row]));
  const records = b.included.map((row) => {
    const answer = recipe.answers[row.id];
    const full = answer?.detail ?? recipe.options.detail === "full";
    const comparison = answer?.comparison
      ? compareRows(recipe.pair, row, index.get(answer.comparison.reference), answer.comparison)
      : undefined;
    return {
      id: row.id,
      ...row.base,
      ...(answer?.comparison
        ? {
            comparison,
            comparison_status: comparison
              ? "computed"
              : "reference outside the selected rules or metric unavailable",
          }
        : {}),
      ...(full ? row.extra : {}),
      match: row.reason,
      review: answer?.review ?? "unreviewed",
      note: answer?.note ?? null,
      sources: row.references,
    };
  });
  const attribution = {
    county:
      "US EPA AirData and CDC PLACES." +
      (recipe.options.geography === "on"
        ? " County geometry attributes from the 2022 US Census Gazetteer."
        : ""),
    rail: "Fintraffic / Digitraffic and the Finnish Meteorological Institute, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Arctic Dataset Lab matched hour-level observations to train arrivals.",
    mri: "Haxby et al., OpenNeuro ds000105, snapshot 3.0.0. Arctic Dataset Lab matched stimulus intervals to volumes in participant 1, run 01.",
    custom:
      "User-supplied source tables. Publisher links are recorded below. Confirm each publisher’s reuse terms before redistribution.",
  }[recipe.pair];
  const payload = {
    schema: recipe.version,
    attribution,
    ...(recipe.brief ? { request: recipe.brief } : {}),
    title: pairNames[recipe.pair],
    pair: recipe.pair,
    options: recipe.options,
    ...(recipe.criteria
      ? { row_conditions: recipe.criteria, rows_before_conditions: b.beforeConditions }
      : {}),
    method: b.method,
    sources,
    caveats: [b.caveat, qualityNote(b)],
    counts: {
      considered: b.input,
      eligible: b.rows.length,
      matched: b.matchedCount,
      exported: records.length,
    },
    decisions: Object.fromEntries(
      Object.entries(recipe.answers).filter(([id]) => b.rows.some((r) => r.id === id)),
    ),
    records,
  };
  const body = JSON.stringify(payload) + "\n";
  return { body, sha: await digest(body), bytes: new TextEncoder().encode(body).length };
}
