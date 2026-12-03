import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { myVoteQuery, putVoteQuery, releaseKey, totalsQuery, type Summary, type Vote } from "../lib/price-survey";

let connection: DatabaseSync | undefined;
function database() {
  if (connection) return connection;
  const dir = path.join(process.cwd(), ".local-data");
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "price-feedback.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=5000");
    db.exec("CREATE TABLE IF NOT EXISTS price_feedback (release TEXT NOT NULL, respondent TEXT NOT NULL, cents INTEGER NOT NULL, fit TEXT NOT NULL, PRIMARY KEY (release, respondent))");
    connection = db;
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
export async function readSurvey(id: string) {
  const db = database();
  const vote = db.prepare(myVoteQuery).get(releaseKey, id);
  const summary = db.prepare(totalsQuery).get(releaseKey);
  return { vote: (vote ?? null) as Vote | null, summary: summary as Summary };
}
export async function recordVote(id: string, vote: Vote) {
  database().prepare(putVoteQuery).run(releaseKey, id, vote.cents, vote.fit);
}
export async function withdrawVote(id: string) {
  database().prepare("DELETE FROM price_feedback WHERE release = ? AND respondent = ?").run(releaseKey, id);
}
