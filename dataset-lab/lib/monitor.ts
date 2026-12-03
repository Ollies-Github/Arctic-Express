import weather from "./rail-weather.json";

export const archive = "https://fmi.b2share.csc.fi/api/records/wx7z0-e3x36/versions?size=100";
export const publisher = "https://fmi.b2share.csc.fi/records/wx7z0-e3x36";
export type Release = { id: string; version: number; at: string; files: Record<string,string> };
export type Phase = { role: string; detail: string; at: string };
export type ReportRun = { at: string; roles: Phase[]; versions: number; latest: number; receipt: string };
export const releaseUrl = (v: Release) => "https://fmi.b2share.csc.fi/records/" + v.id;

export function asOf(history: Release[], cutoff: string) {
  const end = Date.parse(cutoff);
  return history.filter(r => Date.parse(r.at) <= end).sort((a,b) => b.version - a.version)[0];
}
export function coverage(r?: Release) {
  if (!r?.files["Rovaniemi_202512.dat"]) return { label: "0", detail: "December measurements unavailable" };
  if (r.files["Rovaniemi_202512.dat"] !== weather.fileChecksum || r.files["Rovaniemi_Table1.txt"] !== weather.stationChecksum)
    return { label: "Review", detail: "Source bytes changed. Rebuild the spatial and hourly join." };
  const n = weather.rows.filter(row => row.status === "Matched").length;
  return { label: String(n), detail: "matched arrivals out of " + weather.rows.length };
}
export function changes(a?: Release, b?: Release) {
  const x = a?.files ?? {}, y = b?.files ?? {};
  return { added:Object.keys(y).filter(k => !(k in x)), removed:Object.keys(x).filter(k => !(k in y)),
    revised:Object.keys(y).filter(k => k in x && x[k] !== y[k]) };
}
