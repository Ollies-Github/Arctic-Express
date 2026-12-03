import { exampleSha } from "./build-order";
import { isPair, sourceFields } from "./builder-schema";
import example from "./example-county-edition.json";
import { digest } from "./dataset-builder";
import { loadOrder } from "../db/custom-orders";

export type OfferSummary = {
  sha: string;
  bytes: number;
  title: string;
  description: string;
  count: number;
  sourceNames: string[];
  scope: string[];
  reviewedCount: number;
  fields: string[];
  caveats: string[];
};

export async function offerFile(sha: unknown) {
  if (typeof sha !== "string" || !/^[a-f0-9]{64}$/.test(sha)) return null;
  const body =
    sha === exampleSha
      ? JSON.stringify(example) + "\n"
      : (await loadOrder("offer:" + sha))?.payload;
  if (!body || (await digest(body)) !== sha) return null;
  return { body, sha, bytes: new TextEncoder().encode(body).length };
}
export function summary(file: { body: string; sha: string; bytes: number }): OfferSummary {
  const d = JSON.parse(file.body);
  return {
    sha: file.sha,
    bytes: file.bytes,
    title: d.title,
    description: d.method,
    count: d.records.length,
    reviewedCount: d.records.filter(
      (row: { review: string }) => row.review === "accepted" || row.review === "flagged",
    ).length,
    scope: [
      ...(d.options?.state ? [d.options.state] : []),
      ...(isPair(d.pair)
        ? sourceFields[d.pair as keyof typeof sourceFields]
            .filter((f) => ["measure", "period", "coverage", "stimulus", "clock"].includes(f.key))
            .map((f) => f.options.find(([id]) => id === d.options[f.key])?.[1] || d.options[f.key])
            .filter(Boolean)
        : []),
    ],
    sourceNames: d.sources.map((s: { name: string }) => s.name),
    fields: Object.keys(d.records[0] ?? {}).filter(
      (k) => !["id", "note", "sources", "review"].includes(k),
    ),
    caveats: d.caveats,
  };
}
