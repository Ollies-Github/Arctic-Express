import release from "./face-release.json";

export const releaseKey = release.sha256;
export const priceFits = {
  ready: "I could use this release",
  scope: "I need more participants or runs",
  scans: "I need the scan files",
  other: "It does not fit my task",
};
export type Fit = keyof typeof priceFits;
export type Vote = { cents: number; fit: Fit };
export type Summary = { responses: number; atFive: number; usable: number; medianCents: number | null };
export type Survey = { vote: Vote | null; summary: Summary };
export const totalsQuery = `WITH ranked AS (
  SELECT cents, fit, ROW_NUMBER() OVER (ORDER BY cents) AS position, COUNT(*) OVER () AS total
  FROM price_feedback WHERE release = ?
)
SELECT COUNT(*) AS responses,
  COUNT(CASE WHEN cents >= 500 THEN 1 END) AS atFive,
  COUNT(CASE WHEN fit = 'ready' THEN 1 END) AS usable,
  AVG(CASE WHEN position IN ((total + 1) / 2, (total + 2) / 2) THEN cents END) AS medianCents
  FROM ranked`;
export const myVoteQuery = "SELECT cents, fit FROM price_feedback WHERE release = ? AND respondent = ?";
export const putVoteQuery = `INSERT INTO price_feedback (release, respondent, cents, fit) VALUES (?, ?, ?, ?)
  ON CONFLICT (release, respondent) DO UPDATE SET cents = excluded.cents, fit = excluded.fit`;
