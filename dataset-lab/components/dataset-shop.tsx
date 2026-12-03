"use client";
import {exampleSha} from "../lib/build-order";
import { useEffect, useRef, useState } from "react";
import release from "../lib/face-release.json";
import rail from "../public/samples/rail-order-report.json";
import eventRuns from "../lib/haxby-fit-evidence.json";
import { assess, blankAnswers, catalog, checkoutUrl, dateMode, matchingRailRows, purposes, quakeMonth, railSubset, readAnswers, type Answers, type Dataset } from "../lib/dataset-fit";
import { editionCatalog, files } from "../lib/shop-editions";
import { HaxbyRecheck } from "./haxby-recheck";
import { LabNavigation } from "./lab-navigation";

const order: Dataset[] = ["haxby", "retina", "winter", "space", "quake", "air", "rail"];
const storageKey = "arctic-dataset-fit-v1";
const releasePath = "/releases/haxby-faces";
const statusNames = { match: "Matches", subset: "Partial coverage", unknown: "Evidence missing", mismatch: "Does not match" };
const isDataset = (value: string | null): value is Dataset => !!value && Object.hasOwn(catalog, value);
type Drafts = Partial<Record<Dataset, Answers>>;
const printField = (field: string) => field.replace(/_/g, " ");

function RadioQuestion({ number, title, name, options, value, choose }: {
  number: number; title: string; name: string; options: { value: string; label: string }[]; value: string; choose: (value: string) => void;
}) {
  return <fieldset className="fitQuestion"><legend><span>{number}</span>{title}</legend>
    <div>{options.map(option => <label key={option.value} className={value === option.value ? "chosen" : ""}>
      <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => choose(option.value)}/>
      {option.label}</label>)}</div></fieldset>;
}

function RunEvidence() {
  const block = eventRuns.map(run => run.events.filter(([onset]) => Number(onset) >= 48 && Number(onset) <= 70));
  return <section className="fitEvidence"><h3>Can timing give away the label?</h3>
    <p>These are the twelve presentations starting from 48 to 70 seconds in each run.</p>
    <div className="timingBlocks">{block.map((events, i) => <div key={i}><a href={eventRuns[i].url}>Run 0{i + 1}</a>
      <span className={'pulses ' + (i ? "catPulses" : "")} aria-hidden="true">{events.map(([t]) => <i key={t}/>)}</span>
      <strong>{events.length} {events[0][2] === "face" ? "faces" : "cats"}</strong></div>)}</div>
    <p>A rule that guesses “face” from the clock gets every one of these events right in run 01 and every one wrong in run 02. Hold out whole runs when testing a model.</p>
  </section>;
}

function Artwork({ id, compact = false }: { id: Dataset; compact?: boolean }) {
  if (id === "haxby") return <div className={'shopArtwork brainArt' + (compact ? " smallArt" : "")}>
    <img src="/voxels/vol-020-poster.png" alt={compact ? "" : "Measured fMRI signal volume from Haxby participant 1, run 01, volume 020"}/>
    {!compact && <img className="slicesArt" src="/voxels/vol-020-layers.png" alt="The same 3D scan viewed as a stack of slices"/>}
  </div>;
  const description = id === "rail" ? "Each bar represents the delay in minutes for an arrival, ordered by service date. Peach is late and green is early." : editionCatalog[id].image;
  return <div className="shopArtwork"><img src={'/shop/' + id + '.webp'} alt={compact ? "" : description} loading={compact ? "lazy" : "eager"}/></div>;
}

function ProductDetail({ id }: { id: Dataset }) {
  const product = catalog[id];
  const extra = id === "haxby" || id === "rail" ? null : files[id];
  const note = id === "haxby" || id === "rail" ? null : editionCatalog[id];
  return <article className="productDetail" aria-labelledby="product-name">
    <div className="productHeading"><p className="eyebrow">{product.publisher}</p><h2 id="product-name">{product.name}</h2><p>{product.description}</p><a className="mobileFitJump" href="#requirements">Go to the three questions ↓</a></div>
    <figure className={'productFigure art-' + id}><Artwork id={id}/><figcaption>{id === "haxby"
      ? "Vol. 020 · two views of the same measured signal · 47.5–50.0 s"
      : id === "rail" ? "Arrival delay in minutes · December departure dates · bar baseline = on time" : note?.image}</figcaption></figure>
    <div className="productMeta"><strong>{product.file}</strong><span>{product.price}</span></div>
    {id==="retina" && <a className="buildFromSource" href="/releases/retinal-scans">Explore the retinal scans →</a>}
    {id==="air"&&<a className="buildFromSource" href={"/buy?edition="+exampleSha}>Buy the nine-county Alabama edition ↗</a>}
    {["air","rail","winter","haxby"].includes(id)&&<a className="buildFromSource" href={"/builder?pair="+(id==="air"?"county":id==="haxby"?"mri":"rail")}>Build an edition from these sources →</a>}
    <p className="coverageLine"><b>Coverage</b> {id === "haxby" ? "Participant 1 · run 01 · run-relative seconds" : id === "rail" ? "December 2025 departure dates" : note?.dates}</p>
    <section className="knownLimits"><h3>What to know before using it</h3><p>{id === "haxby"
      ? "All ten rows are positive face-stimulus windows from one person and one run. The file records relative seconds. Acquisition month, clinical labels and scan pixels are absent."
      : id === "rail" ? "The dates on the timetable are departure dates. The December 31 train arrived on January 1. This file covers one service with observed arrivals." : note?.limit}</p>
      {id === "air" && <p>{files.air.estimateCount.toLocaleString("en-US")} CDC estimates and {files.air.monitoredCount.toLocaleString("en-US")} monitored EPA counties yield <b>{files.air.rows} matching county codes.</b></p>}
      {id === "retina" && <p>Original partitions: {files.retina.splits.train.toLocaleString("en-US")} training, {files.retina.splits.val} validation and {files.retina.splits.test} test images.</p>}</section>
    {id === "haxby" ? <><RunEvidence/><div className="evidenceLinks"><a href={releasePath}>Inspect the scan and build receipt ↗</a><a href={release.datasetUrl}>OpenNeuro source ↗</a></div></>
    : id === "rail" ? <><div className="exampleRecord"><h3>One source row</h3><dl><div><dt>Departure date</dt><dd>{rail.records.at(-1)?.id}</dd></div><div><dt>Actual arrival (UTC)</dt><dd>{rail.records.at(-1)?.actual_utc.replace("T"," ").slice(0,16)}</dd></div></dl></div><div className="evidenceLinks"><a href={rail.publisher.url}>Digitraffic source ↗</a><a href="/monitor">Explore the weather join ↗</a></div></>
    : extra && note && <><div className="exampleRecord"><h3>One source row</h3><dl>{Object.entries(extra.sample).slice(0,5).map(([field, val]) =>
      <div key={field}><dt>{printField(field)}</dt><dd>{String(val)}</dd></div>)}</dl></div>
      <p className="sourceCredit">{note.attribution}</p><div className="evidenceLinks"><a href={id === "retina" ? extra.sources[2] : extra.sources[0]}>{note.sourceNames[0]} ↗</a><a href={extra.sources[id === "winter" ? 2 : 1]}>{note.sourceNames[1]} ↗</a>{id === "winter" && <a href="/monitor">Inspect the join ↗</a>}</div>
      <details className="fileDigest"><summary>Verify this CSV</summary><p>{extra.bytes.toLocaleString("en-US")} bytes · SHA-256</p><code>{extra.sha256}</code></details></>}
  </article>;
}

function downloadSubset(clock: string, month: string) {
  const blob = new Blob([JSON.stringify(railSubset(clock, month), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = "rovaniemi-" + clock + "-" + month + ".json"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

export function DatasetShop() {
  const [id, setId] = useState<Dataset>("haxby");
  const [drafts, setDrafts] = useState<Drafts>({});
  const [sourceMatches, setSourceMatches] = useState<boolean | null>(null);
  const [checkingSource, setCheckingSource] = useState(false);
  const [ready, setReady] = useState(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const requested = new URLSearchParams(location.search).get("dataset");
    if (isDataset(requested)) setId(requested);
    try {
      const raw = JSON.parse(sessionStorage.getItem(storageKey) || "{}");
      if (raw && typeof raw === "object") setDrafts(Object.fromEntries(order.map(key => [key, readAnswers(key, raw[key])])));
    } catch { /* Answers remain available during this visit. */ }
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) try { sessionStorage.setItem(storageKey, JSON.stringify(drafts)); } catch { /* Storage is optional. */ }
  }, [ready, drafts]);
  const answers = drafts[id] ?? blankAnswers;
  const product = catalog[id];
  const result = assess(id, answers);
  const sourceConflict = id === "haxby" && sourceMatches === false;
  const buy = id === "haxby" && result?.status === "match" && !sourceConflict && !checkingSource;
  useEffect(() => {
    if (!buy || document.querySelector('script[src="https://www.creem.io/embed.js"]')) return;
    const script = document.createElement("script"); script.async = true; script.src = "https://www.creem.io/embed.js";
    document.head.appendChild(script);
  }, [buy]);

  function select(next: Dataset) {
    setId(next);
    const url = new URL(location.href); url.searchParams.set("dataset", next); url.hash = "fit-check";
    history.replaceState(null, "", url);
    section.current?.focus({preventScroll:true}); section.current?.scrollIntoView({block:"start"});
  }
  function answer(key: keyof Answers, value: string) {
    setDrafts(previous => {
      const current = previous[id] ?? blankAnswers;
      const next = { ...current, [key]: value };
      if (key === "clock" && dateMode(current.clock) !== dateMode(value)) next.date = "";
      return { ...previous, [id]: next };
    });
  }
  const mode = dateMode(answers.clock);
  const issues = result && (result.status === "unknown" || result.status === "mismatch");
  const count = [answers.purpose, answers.label, answers.clock && (!mode || result || answers.date) ? answers.clock : ""].filter(Boolean).length;
  return <main className="lab shopPage"><LabNavigation active="shop"/>
    <div id="lab-content" tabIndex={-1}>
      <header className="shopHeader"><div><p className="eyebrow">Arctic Dataset Lab</p><h1>Dataset shop</h1></div>
        <p>Choose a release. Check its labels, coverage and dates against your task before you download.</p></header>
      <nav className="releaseShelf" aria-label="Choose a dataset">{order.map(key =>
        <button key={key} type="button" aria-pressed={key === id} aria-label={'Review ' + catalog[key].name}
          onClick={() => select(key)}><Artwork id={key} compact/><span>{catalog[key].name}</span><small>{catalog[key].price}</small></button>)}</nav>
      <section id="fit-check" ref={section} tabIndex={-1} aria-label="Selected dataset and fit questionnaire" className="fitLayout">
        <ProductDetail id={id}/>
        <div className="fitDesk" id="requirements"><header><p className="eyebrow">Fit questionnaire</p><h2>Will it work for you?</h2>
          <p>Choose your requirements to see which ones this file meets.</p></header>
          <RadioQuestion number={1} title="How will you use it?" name="purpose" options={purposes} value={answers.purpose} choose={v => answer("purpose", v)}/>
          <RadioQuestion number={2} title="What must the file contain?" name="label" options={product.labels} value={answers.label} choose={v => answer("label", v)}/>
          <RadioQuestion number={3} title="Which time matters?" name="clock" options={product.clocks} value={answers.clock} choose={v => answer("clock", v)}/>
          {mode && <label className="fitDate" htmlFor="required-date">{mode === "month" ? "Required month" : mode === "year" ? "Required year" : "Availability cutoff"}
            <input id="required-date" type={mode === "year" ? "text" : mode} inputMode={mode === "year" ? "numeric" : undefined} maxLength={mode === "year" ? 4 : 10}
              placeholder={mode === "year" ? "YYYY" : undefined} value={answers.date} onChange={e => answer("date", e.target.value)}/>
            {mode === "year" && answers.date && !/^[1-9]\d{3}$/.test(answers.date) && <small>Enter a four-digit year.</small>}
          </label>}
          <div className="fitResult" aria-live="polite" aria-atomic="true" data-status={result?.status || "incomplete"}>
            {result ? <><p className="eyebrow">Fit result</p><h3>{sourceConflict ? "The rebuilt rows differ from the release." : result.status === "match" ? "This release fits your brief." : result.status === "subset"
              ? "Part of this file fits." : result.status === "unknown" ? "There’s a gap in the evidence." : "This release misses a requirement."}</h3>
              <ul>{result.findings.map(f => <li key={f.criterion}><div><strong>{f.criterion}</strong><span data-state={f.status}>{statusNames[f.status]}</span></div><p>{f.detail}</p></li>)}</ul>
            </> : <p>{count === 3 ? "Enter a valid date to see your result." : count + " of 3 requirements answered."}</p>}
          </div>
          <div className="shopAction">
            {id === "haxby" && <HaxbyRecheck onVerified={setSourceMatches} onChecking={setCheckingSource}/>}
            {sourceConflict && <p>The publisher check found a mismatch. Review the source files and recheck before opening checkout.</p>}
            {buy && <><a className="storeBuy" href={checkoutUrl} data-creem-checkout="" data-creem-theme="light">Open Creem test checkout <span>↗</span></a>
              <p>US$5 test price · one fixed JSONL file · no real charge.</p></>}
            {id !== "haxby" && result?.status === "match" && <a className="storeBuy freeBuy" href={id === "rail" ? "/samples/rail-order-report.json" : "/shop/" + files[id].filename} download>
              Download {id === "rail" ? "31 rows · JSON" : product.file} <span>↓</span></a>}
            {id === "rail" && result?.status === "subset" && <button className="storeBuy freeBuy" onClick={() => downloadSubset(answers.clock, answers.date)}>Download {matchingRailRows(answers.clock, answers.date).length} matching rows ↓</button>}
            {id === "quake" && result?.status === "subset" && <a className="storeBuy freeBuy" href={"/shop/" + quakeMonth(answers.date)?.filename} download>Download {quakeMonth(answers.date)?.rows.toLocaleString("en-US")} matching rows · CSV in ZIP ↓</a>}
            {issues && <><a className="storeBuy findInstead" href={'/?brief=' + encodeURIComponent(result.brief)}>Find a dataset for these requirements <span>→</span></a>
              <p>Your answers carry into a new source request for review.</p></>}
            {id === "haxby" && <a className="quietShopLink" href={releasePath + "#price-feedback"}>What would you pay for these rows?</a>}
          </div>
        </div>
      </section>
      <footer className="releaseStrip"><strong>Arctic Dataset Lab</strong><a href="/builder">Build a custom dataset →</a></footer>
    </div>
  </main>;
}
