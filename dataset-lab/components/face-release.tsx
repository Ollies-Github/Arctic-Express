"use client";
import { useEffect, useRef, useState } from "react";
import release from "../lib/face-release.json";
import { PriceFeedback } from "./price-feedback";
import "./face-release.css";

const checkout = "https://www.creem.io/test/payment/prod_6p3nu2pH28O2E5Gb1Nipmr";
type EventTiming = { stimulus: string; onset_seconds: number; duration_seconds: number; overlap_seconds: number };
type WindowRow = { id: string; anchor: string; events: EventTiming[]; source: string };
const time = (s: number) => s.toFixed(1) + " s";

function compareWindows(rows: WindowRow[]) {
  const selected = rows.filter(row => row.events.some(event => event.stimulus === "face"));
  if (rows.length !== release.volumes || selected.length !== release.rows.length ||
      new Set(rows.map(row => row.id)).size !== rows.length) return false;
  return release.rows.every(expected => {
    const row = selected.find(v => v.id === expected.id);
    if (!row || row.source !== release.eventsUrl || Number(row.anchor) !== expected.start ||
        row.events.some(e => e.stimulus !== "face")) return false;
    const timings = row.events.map(e => [e.onset_seconds, e.duration_seconds, e.overlap_seconds])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    return JSON.stringify(expected.events) === JSON.stringify(timings);
  });
}

export function FaceRelease() {
  const [index, setIndex] = useState(0);
  const [verification, setVerification] = useState("");
  const [checking, setChecking] = useState(false);
  const verificationLock = useRef(false);
  const [stage, setStage] = useState("");
  const sample = release.rows[index];
  const volume = Number(sample.id.slice(4)) - 1;

  useEffect(() => {
    if (document.querySelector('script[src="https://www.creem.io/embed.js"]')) return;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://www.creem.io/embed.js";
    document.head.appendChild(script);
  }, []);

  async function recheck() {
    if (verificationLock.current) return;
    verificationLock.current = true;
    setChecking(true); setStage("Requesting publisher files…"); setVerification("");
    try {
      const response = await fetch("/api/research", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh", stream: true }) });
      if (!response.ok || !response.body) throw Error("The publisher check could not start.");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "", result = "";
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        pending += chunk.value;
        const lines = pending.split("\n"); pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const item = JSON.parse(line);
          if (item.event === "error") throw Error(item.message);
          if (item.event === "stage") setStage(item.label);
          if (item.event === "result") {
            result = compareWindows(item.data.rows)
              ? "Match. All ten volume IDs, start times and event overlaps agree with the release."
              : "Mismatch. The publisher join differs from the fixed file. Review the sources before using it.";
          }
        }
      }
      if (!result) throw Error("The connection ended before verification finished.");
      setVerification(result);
    } catch (e) {
      setVerification("Check incomplete. " + (e instanceof Error ? e.message : "Try again."));
    } finally { verificationLock.current = false; setChecking(false); }
  }

  return <main className="releasePage">
    <header><a className="homeBrand" href="/"><span className="brandmark" aria-hidden="true">≋</span> Arctic Dataset Lab</a><nav><a href="/monitor">Source monitor ↗</a><a href="/">← Workspace</a></nav></header>
    <div className="releaseIntro">
      <div><p className="eyeline">Haxby object viewing · OpenNeuro {release.snapshot}</p><h1>Find the scans recorded while a face was on screen.</h1>
        <p>Ten labelled fMRI windows from one run, ready to test whether an analysis pipeline lines up images with experiment events.</p>
        <a className="inspectLink" href="#sample">Inspect a labelled window ↓</a></div>
      <aside className="purchase"><p className="eyeline">Dataset download</p><h2>Face stimulus windows</h2>
        <p>10 metadata rows · JSONL · {(release.size / 1024).toFixed(1)} KiB</p>
        <p className="price"><strong>US$5</strong> <span>one time</span></p>
        <a className="creemBuy" href={checkout} data-creem-checkout="" data-creem-theme="light">
          <svg width="15" height="15" viewBox="0 0 121 121" fill="none" aria-hidden="true"><path d="M22.1102 11C24.1187 11 25.9669 12.0982 26.9281 13.8619L51.2059 58.4106C52.5699 60.9134 55.7048 61.8368 58.2077 60.473C60.7108 59.109 61.6342 55.9742 60.2701 53.4712L41.5466 19.113C39.554 15.4566 42.2004 11 46.3645 11H103.806C107.885 11 110.539 15.2933 108.715 18.9416L65.0579 106.254C63.0356 110.298 57.2654 110.298 55.2431 106.254L11.5863 18.9416C9.76212 15.2933 12.4156 11 16.4946 11H22.1102Z" fill="currentColor"/></svg>Buy with Creem</a>
        <small>Test checkout. No real charge.</small><a className="priceLink" href="#price-feedback">Tell us what you would pay</a>
      </aside>
    </div>

    <section className="samplePanel" id="sample">
      <div className="sampleInfo"><p className="eyeline">Sample inspector</p><h2>See why this window qualifies.</h2>
        <p>Each row connects a scan window to the published onset and duration of a face presentation.</p>
        <label htmlFor="releaseVolume">Inspect a volume</label><select id="releaseVolume" value={index} onChange={e => setIndex(Number(e.target.value))}>
        {release.rows.map((r, i) => <option key={r.id} value={i}>{r.id} · {time(r.start)}–{time(r.end)}</option>)}</select>
        <dl><div><dt>Scan window</dt><dd>{time(sample.start)} – {time(sample.end)}</dd></div><div><dt>Face onset{sample.events.length > 1 ? "s" : ""}</dt><dd>{sample.events.map(e => time(e[0])).join(" / ")}</dd></div>
        <div><dt>Time overlapping a face</dt><dd>{time(sample.events.reduce((sum, e) => sum + e[2], 0))}</dd></div></dl>
      </div>
      <div className="sampleImage"><div role="img" aria-label={"Axial fMRI preview of " + sample.id} style={{ backgroundPosition: (volume % 11) * 10 + "% " + Math.floor(volume / 11) * 10 + "%" }}/>
        <span>{sample.id.toUpperCase()} · AXIAL PREVIEW</span></div>
    </section>

    <div className="releaseEvidence">
      <section><p className="eyeline">How it was made</p><h2>From two clocks to one table</h2>
        <ol className="recipeList">
          <li><b>Read the experiment.</b> Keenable retrieved the <a href={release.eventsUrl}>stimulus log</a> and <a href={release.timingUrl}>scan timing</a> for participant 1, run 01.</li>
          <li><b>Match by time.</b> Compare {release.presentations} presentation events with {release.volumes} consecutive 2.5-second scan windows. Keep positive time overlaps.</li>
          <li><b>Keep the face presentations.</b> {release.faceEvents} distinct face events touch {release.rows.length} windows. Two onsets can belong to the same window.</li>
        </ol><button disabled={checking} onClick={recheck}>{checking ? "Checking publisher files…" : "Recheck the join with Keenable"}</button>
        <p className="checkResult" role="status">{checking ? stage : verification}</p>
      </section>
      <section><p className="eyeline">Release quality</p><h2>What you can trust</h2>
        <dl className="qualityRows"><div><dt>Repeated volume IDs</dt><dd>{release.duplicateIds}</dd></div>
        <div><dt>Rows with positive face overlap</dt><dd>{release.rows.length} / {release.rows.length}</dd></div>
        <div><dt>Rows linked to both sources</dt><dd>{release.rows.length} / {release.rows.length}</dd></div>
        <div><dt>Coverage</dt><dd>1 person · 1 run</dd></div></dl>
        <p>Use this as a timing test. The label records what was shown on screen. Clinical outcomes and measured brain-response labels are outside its scope.</p>
        <details><summary>Release file and publisher sources</summary>
          <p>Creem delivers <code>labelled-volumes.jsonl</code>. Each row links to the <a href={release.volumeUrl}>source scan</a> and stimulus log. The original imaging files remain on <a href={release.datasetUrl}>OpenNeuro</a>.</p>
          <small>File SHA-256</small><code className="digest">{release.sha256}</code>
        </details>
      </section>
    </div>
    <section className="buildReceipt" id="usage" aria-labelledby="usage-title">
      <p className="eyeline">Original build · {release.usage.rateDate}</p>
      <h2 id="usage-title">Token usage and cost</h2>
      <div className="receiptGrid">
        <div><h3>Anthropic</h3><p><strong>{release.usage.inputTokens.toLocaleString("en-US")}</strong> input tokens · <strong>{release.usage.outputTokens.toLocaleString("en-US")}</strong> output tokens</p>
          <p><code>{release.usage.model}</code><br/>Cache reads {release.usage.cacheRead} · writes {release.usage.cacheWrite}</p>
          <p>Estimated model cost <b>US${release.usage.modelEstimatedUsd}</b>. The build receipt records usage. Invoice total unavailable.</p></div>
        <div><h3>Keenable</h3><p><strong>{release.usage.calls}</strong> API calls</p><p>{release.usage.searches} search and one batch fetch covering {release.usage.pages} publisher files.</p>
          <p><b>US${release.usage.allowanceUsd}</b> in free allowance used · <b>US${release.usage.prepaidUsd}</b> prepaid spend.</p></div>
      </div>
      <p className="receiptFoot">Rechecking the join uses a keyless fetch and zero model tokens. Creem’s US$5 is the buyer’s test price for the file.</p>
    </section>
    <PriceFeedback/>
    <footer><span>Arctic Dataset Lab</span><a href="/">Return to workspace ↑</a></footer>
  </main>;
}
