"use client";
import { useEffect, useState, type FormEvent } from "react";
import { priceFits, type Fit, type Survey } from "../lib/price-survey";

export function PriceFeedback() {
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [amount, setAmount] = useState("");
  const [fit, setFit] = useState<Fit | "">("");
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");

  async function sync(method: "GET" | "POST" | "DELETE") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/price-feedback", {
        method, cache: "no-store",
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cents: Math.round(Number(amount) * 100), fit }) } : {}),
      });
      const result = await response.json() as Survey & { error?: string };
      if (!response.ok) throw Error(result.error || "Could not sync the survey.");
      const next = result as Survey;
      setSurvey(next);
      setAmount(next.vote ? String(next.vote.cents / 100) : "");
      setFit(next.vote?.fit ?? "");
      setMessage(method === "POST" ? "Response saved. You can revise it here." : method === "DELETE" ? "Your response was removed." : "");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load responses.");
    } finally { setBusy(false); }
  }
  useEffect(() => { void sync("GET"); }, []);
  function submit(e: FormEvent) { e.preventDefault(); if (!busy && fit && amount.trim()) void sync("POST"); }
  return <section className="pricingSurvey" id="price-feedback">
    <div><p className="eyeline">Buyer feedback</p><h2>What would this file be worth to you?</h2>
      <p>Think about preparing these same ten rows yourself. Enter your maximum one-time price, including zero.</p>
      {survey && <div className="surveyStats"><b>{survey.summary.responses} {survey.summary.responses === 1 ? "response" : "responses"}</b>
      {survey.summary.medianCents != null && <span>Median maximum price <strong>US${(survey.summary.medianCents / 100).toFixed(2)}</strong></span>}
      {survey.summary.responses > 0 && <span>{survey.summary.atFive} at US$5 or more · {survey.summary.usable} could use it as delivered</span>}
      <small>Stated prices after seeing the US$5 offer. Responses are counted by browser.</small></div>}
    </div>
    <form onSubmit={submit}><label htmlFor="buyer-price">Your maximum price (USD)</label>
      <input id="buyer-price" type="number" step=".01" min="0" max="100000" required value={amount} placeholder="0.00" onChange={e => setAmount(e.target.value)}/>
      <label htmlFor="buyer-fit">How does this release fit your task?</label>
      <select id="buyer-fit" value={fit} required onChange={e => setFit(e.target.value as Fit)}>
        <option value="">Choose one</option>{Object.entries(priceFits).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
      <div className="surveyActions"><button className="primary" disabled={busy || !survey || !fit || !amount.trim()}>{busy ? "Syncing…" : survey?.vote ? "Update response" : "Save response"}</button>
      {survey?.vote && <button type="button" disabled={busy} onClick={() => sync("DELETE")}>Remove mine</button>}
      {!busy && !survey && <button type="button" onClick={() => sync("GET")}>Reload survey</button>}</div>
      <small>Optional and anonymous. The checkout price stays US$5.</small>
      <p role="status">{message}</p>
    </form>
  </section>;
}
