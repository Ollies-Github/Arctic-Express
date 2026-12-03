import rail from "../public/samples/rail-order-report.json";

import { editionCatalog, files, type Edition } from "./shop-editions";

export type Dataset = "haxby" | "rail" | Edition;
export type Answers = { purpose: string; label: string; clock: string; date: string };
export const blankAnswers: Answers = { purpose: "", label: "", clock: "", date: "" };
export const checkoutUrl = "https://www.creem.io/test/payment/prod_6p3nu2pH28O2E5Gb1Nipmr";
export const purposes = [
  { value: "inspect", label: "Check a data pipeline" },
  { value: "train", label: "Train or evaluate a model" },
  { value: "cause", label: "Study cause and effect" },
];
export const catalog = {
  ...editionCatalog,
  haxby: {
    name: "Face stimulus windows", publisher: "OpenNeuro · Haxby 3.0.0",
    description: "Match the moment a face appeared on screen to the fMRI volume being recorded.",
    file: "10 rows · JSONL", price: "US$5 test price",
    labels: [
      { value: "stimulus", label: "Face presentation times" },
      { value: "scans", label: "3D scan files" },
      { value: "clinical", label: "Clinical outcomes" },
    ],
    clocks: [
      { value: "relative", label: "Seconds from run start" },
      { value: "acquired", label: "Month the scans were taken" },
      { value: "asof", label: "Available by a cutoff" },
    ],
  },
  rail: {
    name: "Rovaniemi arrivals", publisher: "Fintraffic · Digitraffic",
    description: "Compare scheduled and observed arrivals for train 265 on its overnight journey.",
    file: rail.records.length + " rows · JSON", price: "Free sample",
    labels: [
      { value: "arrivals", label: "Arrival delay" },
      { value: "weather", label: "Weather at arrival" },
      { value: "cancellations", label: "Cancelled services" },
    ],
    clocks: [
      { value: "service", label: "Departure month" },
      { value: "arrival", label: "Arrival month (UTC)" },
      { value: "asof", label: "Available by a cutoff" },
    ],
  },
};

export function readAnswers(dataset: Dataset, input: unknown): Answers {
  if (!input || typeof input !== "object") return { ...blankAnswers };
  const raw = input as Partial<Answers>;
  const has = (choices: { value: string }[], value: unknown) =>
    choices.find(option => option.value === value)?.value ?? "";
  return {
    purpose: has(purposes, raw.purpose),
    label: has(catalog[dataset].labels, raw.label),
    clock: has(catalog[dataset].clocks, raw.clock),
    date: typeof raw.date === "string" && raw.date.length <= 10 ? raw.date : "",
  };
}

export function dateMode(clock: string) {
  if (clock === "asof") return "date";
  if (clock === "year") return "year";
  if (["acquired", "service", "arrival", "month"].includes(clock)) return "month";
  return null;
}

function validDate(value: string, mode: "date" | "month" | "year") {
  if (mode === "year") return /^[1-9]\d{3}$/.test(value);
  const day = mode === "month" ? value + "-01" : value;
  if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(day) || day.startsWith("0000")) return false;
  const timestamp = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === day;
}

type Status = "match" | "subset" | "unknown" | "mismatch";
type Finding = { criterion: string; status: Status; detail: string };
export type Assessment = { status: Status; findings: Finding[]; brief: string };

export function matchingRailRows(clock: string, month: string) {
  if (clock !== "service" && clock !== "arrival") return [];
  return rail.records.filter(row => (clock === "service" ? row.id : row.actual_utc).slice(0, 7) === month);
}

export function railSubset(clock: string, month: string) {
  const records = matchingRailRows(clock, month);
  return {
    collection: rail.collection, source_file: "/samples/rail-order-report.json",
    selection: { basis: clock === "service" ? "departure service date" : "actual arrival UTC", month },
    row_count: records.length, publisher: rail.publisher, attribution: rail.attribution, records,
  };
}

export function quakeMonth(date: string) {
  const months = files.quake.months;
  return Object.hasOwn(months, date) ? months[date as keyof typeof months] : undefined;
}

export function assess(dataset: Dataset, input: Answers): Assessment | null {
  const { purpose, label, clock, date } = readAnswers(dataset, input);
  const mode = dateMode(clock);
  if (!purpose || !label || !clock || (mode && !validDate(date, mode))) return null;
  const mri = dataset === "haxby";
  const findings: Finding[] = [];
  function add(criterion: string, status: Status, detail: string) {
    findings.push({ criterion, status, detail });
  }
  if (dataset !== "haxby" && dataset !== "rail") {
    const item = editionCatalog[dataset];
    if (purpose === "inspect") add("Intended use", "match", "The source-linked rows support inspection and pipeline checks.");
    else if (purpose === "train") add("Intended use", dataset === "retina" ? "match" : "mismatch", item.training);
    else add("Intended use", "mismatch", item.causal);
    add("Labels and files", label === "target" ? "match" : "mismatch", label === "target" ? item.labelProof : item.missing);
    if (clock === "asof") add("Time coverage", "unknown", "Public availability of this exact file by " + date + " is unverified. Request a dated snapshot before using it for historical evaluation.");
    else if (clock === "acquired") add("Time coverage", "unknown", "Image acquisition in " + date + " is unverified. The benchmark splits do not provide examination dates.");
    else if (dataset === "quake" && clock === "month") {
      const partition = quakeMonth(date);
      add("Time coverage", partition ? "subset" : "mismatch", partition ? partition.rows.toLocaleString("en-US") + " recorded events have a UTC origin in " + date + ". This download contains only those events." : "The catalogue covers January through December 2022. Your selection is " + date + ".");
    }
    else if (clock === "undated") add("Time coverage", "match", "All original train, validation and test assignments are retained.");
    else add("Time coverage", date === item.period ? "match" : "mismatch", "The " + files[dataset].rows + " exported rows cover " + item.period + " by " + item.clock.toLowerCase() + ". Your selection is " + date + ".");
  } else {
    if (purpose === "inspect") {
      add("Intended use", "match", mri ? "Use the ten windows to check your event-to-volume join." : "Use the publisher timestamps to check a timetable or delay calculation.");
    } else if (purpose === "train") {
      add("Intended use", "mismatch", mri ? "All ten windows contain a face presentation from the same person and run. Add negative examples and hold out entire runs or participants for evaluation." : "One train and one winter month give no independent test across routes or seasons. Request more services and a later evaluation period.");
    } else {
      add("Intended use", "mismatch", mri ? "Stimuli occur in blocks. Time in the run can stand in for the label. This release cannot establish a causal brain response." : "Weather, season and operating conditions can vary together. These arrivals alone cannot establish what caused a delay.");
    }
    if (label === "stimulus" || label === "arrivals") {
      add("Labels and files", "match", mri ? "Each JSONL row links a face presentation to a 2.5-second fMRI window." : "Each record includes scheduled arrival, actual arrival and delay in seconds.");
    } else {
      const reasons: Record<string, string> = {
        scans: "This JSONL contains timing metadata. Download the original 3D scan series from OpenNeuro.",
        clinical: "The study labels what appeared on a screen. It contains no diagnosis or patient outcome labels.",
        weather: "This sample contains train observations. The source monitor has the separate join to hourly weather, with the station distance and missing matches.",
        cancellations: "The sample requires an observed arrival. Cancelled trains are absent from this selection.",
      };
      add("Labels and files", "mismatch", reasons[label]);
    }
    if (clock === "relative") {
      add("Time coverage", "match", "Event onsets and scan windows share the same run-relative clock, in seconds.");
    } else if (clock === "acquired") {
      add("Time coverage", "unknown", "Acquisition month " + date + " cannot be verified from these rows. The OpenNeuro version date describes a release.");
    } else if (clock === "asof") {
      add("Time coverage", "unknown", "This shop has no dated archive proving this exact export was available by " + date + ". Request an archived copy and a matching file checksum.");
    } else {
      const count = matchingRailRows(clock, date).length;
      const basis = clock === "service" ? "departure date" : "actual arrival in UTC";
      add("Time coverage", count === 0 ? "mismatch" : count < rail.records.length ? "subset" : "match",
        count + " of " + rail.records.length + " rows match " + date + " by " + basis + ".");
    }
  }
  const status = (["mismatch", "unknown", "subset", "match"] as const).find(item => findings.some(f => f.status === item))!;
  const labelText = catalog[dataset].labels.find(option => option.value === label)!.label;
  const purposeText = purposes.find(option => option.value === purpose)!.label;
  const clockText = catalog[dataset].clocks.find(option => option.value === clock)!.label;
  const brief = "Find " + (mri ? "fMRI" : dataset === "rail" ? "Rovaniemi rail" : catalog[dataset].name) + " datasets for " + labelText.toLowerCase() +
    ". Intended use: " + purposeText.toLowerCase() + ". Required time evidence: " + clockText.toLowerCase() +
    (mode ? " " + date : "") + ". Include publisher sources and coverage limits.";
  return { status, findings, brief };
}
