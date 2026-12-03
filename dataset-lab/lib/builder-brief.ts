import { defaults, isPair, stimuli, type Pair } from "./builder-schema";
export function briefPair(text: string): Pair {
  if (
    /\b(tumou?rs?|lesions?|cancer|gliomas?|segmentation|diagnos(?:is|es|tic))\b/i.test(text) &&
    /\b(?:f?mri|scan[s]?)\b/i.test(text)
  )
    return "custom";
  if (/retinopathy|retina|fundus|\bDR\b/i.test(text)) return "custom";
  if (/\b(?:f?mri|scan windows?|openneuro|haxby)\b/i.test(text)) return "mri";
  if (/\b(?:trains?|rail|railway|rovaniemi|digitraffic)\b/i.test(text)) return "rail";
  if (/\b(?:count(?:y|ies)|asthma|copd|diabetes|aqi|epa|places)\b/i.test(text)) return "county";
  return "custom";
}
export function builderLink(text: string) {
  const search = new URLSearchParams({ pair: briefPair(text), brief: text.slice(0, 620) });
  return "/builder?" + search.toString();
}
const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
function requestedPeriod(text: string) {
  const numeric = text.match(
    /\b((?:19|20)\d{2})[-/](0?[1-9]|1[0-2])(?:[-/](0?[1-9]|[12]\d|3[01]))?\b/,
  );
  if (numeric)
    return (
      numeric[1] +
      "-" +
      numeric[2].padStart(2, "0") +
      (numeric[3] ? "-" + numeric[3].padStart(2, "0") : "")
    );
  const named = text.toLowerCase().match(/\b([a-z]+)\.?\s+((?:19|20)\d{2})\b/);
  if (named) {
    const idx = months.findIndex((m) => m === named[1] || m.slice(0, 3) === named[1]);
    if (idx >= 0) return named[2] + "-" + String(idx + 1).padStart(2, "0");
  }
  return text.match(/\b(?:19|20)\d{2}\b/)?.[0];
}
export function recipeForBrief(text: string, override: unknown) {
  const pair = isPair(override) ? override : briefPair(text),
    r = defaults(pair);
  r.brief = text.trim().slice(0, 620);
  if (pair === "county") {
    if (/diabet/i.test(text)) r.options.measure = "DIABETES";
    if (/copd|obstructive/i.test(text)) r.options.measure = "COPD";
    if (/census|land area|geograph/i.test(text)) r.options.geography = "on";
    if (/above 100|unhealthy days/i.test(text)) r.options.exposure = "unhealthy";
    const days = text.match(/\b(270|330|365)\s+(?:measured |monitoring )?days\b/i);
    if (days) r.options.coverage = days[1];
  }
  if (pair === "mri") {
    const label = stimuli.find(
      ([key]) => key !== "all" && new RegExp("\\b" + key + "s?\\b", "i").test(text),
    );
    if (label) r.options.stimulus = label[0];
    if (/june\s+2022|2022[-/]06/i.test(text)) r.options.period = "2022-06";
  }
  if (pair === "county" && /june\s+2022|2022[-/]06/i.test(text)) r.options.period = "2022-06";
  if (pair === "rail") {
    if (/depart|service date/i.test(text)) r.options.clock = "service";
    if (/january\s+2026|2026-01/i.test(text)) r.options.period = "2026-01";
    else if (/december\s+2025|2025-12/i.test(text)) r.options.period = "2025-12";
  }
  const period = requestedPeriod(text);
  if (period && pair !== "custom") r.options.period = period;
  if (/caus(?:al|e|ation)|confound/i.test(text)) r.options.purpose = "cause";
  else if (/train(?:ing)? (?:an? |the )?model|forecast|predict/i.test(text))
    r.options.purpose = "model";
  return r;
}
