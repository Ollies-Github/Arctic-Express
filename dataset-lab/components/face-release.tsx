"use client";
import { useState } from "react";
import release from "../lib/face-release.json";
import { HaxbyRecheck } from "./haxby-recheck";
import { PriceFeedback } from "./price-feedback";
import { LabNavigation } from "./lab-navigation";
import { VolumeInspector } from "./volume-inspector";
import "./face-release.css";

const time = (s: number) => s.toFixed(1) + " s";

export function FaceRelease() {
  const [index, setIndex] = useState(0);
  const sample = release.rows[index];
  const volume = Number(sample.id.slice(4)) - 1;

  const overlap=sample.events.reduce((sum,e)=>sum+e[2],0);
  return <main className="lab releasePage"><LabNavigation active="release"/>
    <div id="lab-content" tabIndex={-1}>
    <div className="releaseHero" id="sample">
      <div className="releaseLead"><p className="eyebrow">OpenNeuro · Haxby {release.snapshot}</p><h1>Face stimulus windows</h1>
        <p>Test whether your pipeline matches a scan to the moment a face appeared on screen. Each row gives the window, the event onset and their overlap.</p>
        <dl className="releaseFacts"><div><dt>Labelled windows</dt><dd>{release.rows.length}</dd></div><div><dt>Face events</dt><dd>{release.faceEvents}</dd></div><div><dt>Participant / run</dt><dd>1 / 01</dd></div></dl>
        <div className="sampleInfo"><label htmlFor="releaseVolume">Inspect a labelled window</label><select id="releaseVolume" value={index} onChange={e=>setIndex(Number(e.target.value))}>
        {release.rows.map((r,i)=><option key={r.id} value={i}>{r.id} · {time(r.start)}–{time(r.end)}</option>)}</select>
        <div className="overlapHeading"><span>Face on screen</span><strong>{time(overlap)} overlap</strong></div>
        <div className="overlapBar" role="img" aria-label={"Face events overlap "+time(overlap)+" within the "+time(sample.end-sample.start)+" window"}>
          {sample.events.map(e=>{const left=Math.max(e[0],sample.start);return <i key={e[0]} style={{left:((left-sample.start)/(sample.end-sample.start)*100)+"%",width:(e[2]/(sample.end-sample.start)*100)+"%"}}/>;})}
        </div><div className="overlapTicks"><span>{time(sample.start)}</span><span>{time(sample.end)}</span></div>
        <p className="onsets">Face onset{sample.events.length===1?"":"s"} · {sample.events.map(e=>time(e[0])).join(" / ")}</p></div>
        <a className="inlineAction" href="#checkout">Review the US$5 download</a>
      </div>
      <section className="viewer scannerShell" aria-label="Release volume inspector"><div className="viewerHeading"><div><p className="eyebrow">Participant 1 · Run 01</p><h2>Sample inspector</h2></div><i className="stackMark" aria-hidden="true"/></div>
        <VolumeInspector index={volume} id={sample.id} start={String(sample.start)} stimulus="face"/></section>
    </div>
      <aside className="purchase" id="checkout"><div><p className="eyeline">Fixed dataset release</p><h2>Download the labelled rows</h2>
        <p>10 metadata rows · JSONL · {(release.size / 1024).toFixed(1)} KiB · Publisher links included</p></div><div className="checkoutDetails">
        <p className="price"><strong>US$5</strong> <span>one time</span></p>
        <a className="creemBuy" href="/shop?dataset=haxby#fit-check">Check fit and review Creem checkout →</a>
        <small>Sandbox checkout · US$0 charged.</small><a className="priceLink" href="#price-feedback">Tell us what you would pay</a>
      </div></aside>
    <div className="releaseEvidence">
      <section><p className="eyeline">How it was made</p><h2>How the labels were joined</h2>
        <ol className="recipeList">
          <li><b>Read the experiment.</b> Keenable retrieved the <a href={release.eventsUrl}>stimulus log</a> and <a href={release.timingUrl}>scan timing</a> for participant 1, run 01.</li>
          <li><b>Match by time.</b> Compare {release.presentations} presentation events with {release.volumes} consecutive 2.5-second scan windows. Keep positive time overlaps.</li>
          <li><b>Keep the face presentations.</b> {release.faceEvents} distinct face events touch {release.rows.length} windows. Two onsets can belong to the same window.</li>
        </ol><HaxbyRecheck/>
      </section>
      <section><p className="eyeline">Release quality</p><h2>Label quality</h2>
        <dl className="qualityRows"><div><dt>Repeated volume IDs</dt><dd>{release.duplicateIds}</dd></div>
        <div><dt>Rows with positive face overlap</dt><dd>{release.rows.length} / {release.rows.length}</dd></div>
        <div><dt>Rows linked to both sources</dt><dd>{release.rows.length} / {release.rows.length}</dd></div>
        <div><dt>Coverage</dt><dd>1 person · 1 run</dd></div></dl>
        <p>These labels record what the participant saw during the scan. Use them to test event timing.</p>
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
    <footer className="releaseStrip"><strong>Arctic Dataset Lab</strong><a href="/">Return to workspace</a></footer>
    </div></main>;
}
