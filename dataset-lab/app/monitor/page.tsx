"use client";
import {useEffect,useRef,useState} from "react";
import saved from "../../lib/fmi-releases.json";
import weather from "../../lib/rail-weather.json";
import {asOf,changes,coverage,publisher,releaseUrl,type Phase,type Release,type ReportRun} from "../../lib/monitor";
import {LabNavigation} from "../../components/lab-navigation";
import "./monitor.css";

const savedHistory=saved as Release[];
const roles=["Source reader","Version checker","Join reviewer"];
const storageKey="arctic-fmi-monitor-runs-v1";
const initialFrom="2025-12-31T23:59",initialTo="2026-01-15T00:00";
function dateTime(iso:string){return iso.replace("T"," ").slice(0,16)+" UTC"}
function point(value:string){return value?value+":00Z":""}
function Panel({label,row}:{label:string;row?:Release}){
  const c=coverage(row);
  const known=c.label!=="Review", matches=Number(c.label)>0;
  return <article className="cutPanel"><div className="cutHead"><small>{label}</small><b>{row?"Release "+row.version:"Before first release"}</b></div>
    <div className="cutMetric"><strong>{c.label}</strong>{known&&<span>/ {weather.rows.length} arrivals</span>}</div>
    <div className="coverageStrip" role="img" aria-label={known?c.label+" of "+weather.rows.length+" arrivals matched":"Coverage needs review"}>
      {weather.rows.map(r=><i key={r.serviceDate} data-hit={matches&&r.status==="Matched"}/>)}</div>
    <p>{known?(matches?"Arrivals with an hourly temperature":"December temperatures unavailable"):c.detail}</p>
    {row&&<a href={releaseUrl(row)}>{dateTime(row.at)}</a>}</article>;
}
function cutoffMinute(timestamp:string) {
  return new Date(Math.ceil(Date.parse(timestamp)/60000)*60000).toISOString().slice(0,16);
}
export default function Monitor(){
  const [history,setHistory]=useState<Release[]>(savedHistory);
  const [from,setFrom]=useState(initialFrom),[to,setTo]=useState(initialTo);
  const [phases,setPhases]=useState<Phase[]>([]),[busy,setBusy]=useState(false),[watch,setWatch]=useState(false);
  const [runs,setRuns]=useState<ReportRun[]>([]),[error,setError]=useState(""),[evidence,setEvidence]=useState(false);
  const [finished,setFinished]=useState(false),[partial,setPartial]=useState<number|null>(null);
  const [lastRun,setLastRun]=useState(""),[showChanges,setShowChanges]=useState(false);
  const verified=useRef<Release[]>(savedHistory);
  const [prior,setPrior]=useState<Release|null>(null),[incoming,setIncoming]=useState<Release|null>(null);
  const lock=useRef(false),active=useRef<AbortController|null>(null);
  useEffect(()=>{
    try {const savedRuns=JSON.parse(localStorage.getItem(storageKey)||"[]");if(Array.isArray(savedRuns))setRuns(savedRuns.slice(0,20));}catch{}
    return ()=>active.current?.abort();
  },[]);
  async function check(){
    if(lock.current)return;
    const controller=new AbortController();active.current=controller;lock.current=true;
    setPrior(verified.current.at(-1)??null);setIncoming(null);setBusy(true);setError("");setEvidence(false);setPartial(null);setFinished(false);setPhases([]);
    const stages:Phase[]=[];
    try{
      const response=await fetch("/api/source-monitor",{cache:"no-store",signal:controller.signal});
      if(!response.ok||!response.body)throw Error("Could not start the source check.");
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending="",committed=false;
      for(;;){
        const {value,done}=await reader.read();if(done)break;
        pending+=value;const lines=pending.split("\n");pending=lines.pop()||"";
        for(const line of lines){
          if(!line)continue;
          const item=JSON.parse(line);
          if(item.type==="error")throw Error(item.message+". "+item.receipt);
          if(item.type==="phase"){stages.push({role:item.role,detail:item.detail,at:item.at});setPhases([...stages]);}
          if(item.type==="evidence")setEvidence(true);
          if(item.type==="history"){setPartial(item.releases.length);setIncoming(item.releases.at(-1));}
          if(item.type==="result"){
            const next:Release[]=item.releases;
            const run:ReportRun={at:item.at,versions:next.length,latest:next[next.length-1].version,roles:stages,receipt:item.receipt};
            verified.current=next;setHistory(next);setLastRun(item.at);setFinished(true);committed=true;
            setRuns(prev=>{const updated=[run,...prev].slice(0,20);try{localStorage.setItem(storageKey,JSON.stringify(updated))}catch{}return updated});
          }
        }
      }
      if(!committed)throw Error("Connection ended before the comparison was verified.");
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Source unavailable.");}
    finally{lock.current=false;if(!controller.signal.aborted)setBusy(false)}
  }
  useEffect(()=>{if(!watch)return;void check();const id=window.setInterval(check,300000);return ()=>clearInterval(id)},[watch]);
  const ordered=Boolean(from&&to&&from<=to);
  const before=asOf(history,point(from)),after=asOf(history,point(to)),diff=changes(before,after);
  const available=ordered && after && after.files["Rovaniemi_202512.dat"]===weather.fileChecksum && after.files["Rovaniemi_Table1.txt"]===weather.stationChecksum;
  function downloadJoined(){
    if(!available||!after)return;
    const file={asOf:point(to),weatherRelease:releaseUrl(after),cohort:"Retrospective Fintraffic arrival snapshot",...weather,
      attribution:"Fintraffic / Digitraffic and Finnish Meteorological Institute (Korhonen et al.), CC BY 4.0",licence:"https://creativecommons.org/licenses/by/4.0/"};
    const url=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="rovaniemi-arrivals-weather-v"+after.version+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  const timeline=history.slice().reverse();
  function compareRelease(row:Release){
    const chronological=[...history].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    const i=chronological.findIndex(r=>r.id===row.id);
    const previous=chronological[i-1];
    setFrom(previous?cutoffMinute(previous.at):new Date(Date.parse(row.at)-60000).toISOString().slice(0,16));
    setTo(cutoffMinute(row.at)); setShowChanges(false);
    document.getElementById("release-comparison")?.scrollIntoView({block:"start"});
  }
  return <main className="lab monitor"><LabNavigation active="monitor"/>
    <div id="lab-content" tabIndex={-1}>
    <div className="monitorHead"><div><p className="eyebrow">Digitraffic × Finnish Meteorological Institute</p><h1>Source monitor</h1>
      <p>Find the first weather release that can explain train 265’s December arrivals in Rovaniemi.</p></div>
      <div className="monitorButtons"><button className="primary" disabled={busy} onClick={check}>{busy?"Checking sources…":"Check sources now"}</button>
      <button aria-pressed={watch} onClick={()=>setWatch(v=>!v)}>{watch?"Stop watching":"Watch every 5 min"}</button></div></div>
    <p className="watchNote" role="status">{watch?"Watching while this page is open. ":""}{lastRun?"Last checked "+dateTime(lastRun)+".":"Showing the saved publisher history."} Recheck to pick up releases published while you were away.</p>
    <section className="compare" id="release-comparison"><div className="compTitle"><div><p className="mono">Publisher release history</p><h2>Compare releases</h2></div>
      <form key={from+"|"+to} className="cutoffs" onSubmit={e=>{e.preventDefault();const inputs=new FormData(e.currentTarget);setFrom(String(inputs.get("before")||""));setTo(String(inputs.get("after")||""));}}>
        <label>Before · UTC<input name="before" type="datetime-local" required defaultValue={from}/></label>
        <label>After · UTC<input name="after" type="datetime-local" required defaultValue={to}/></label>
        <button type="submit">Compare dates</button></form></div>
      {ordered?<><div className="cutGrid"><Panel label="Before" row={before}/><Panel label="After" row={after}/></div>
      <p className="diffLine"><b>{diff.added.length} added · {diff.revised.length} changed · {diff.removed.length} removed</b> <button onClick={()=>setShowChanges(v=>!v)} aria-expanded={showChanges}>{showChanges?"Hide file changes":"Inspect file changes"}</button></p>
      {showChanges&&<ul className="fileChanges">{(["added","revised","removed"] as const).flatMap(key=>diff[key].map(f=><li key={key+f}>{key} · <code>{f}</code></li>))}{!diff.added.length&&!diff.revised.length&&!diff.removed.length&&<li>The file lists and checksums match.</li>}</ul>}
      </>:<p role="alert">Choose two dates with Before earlier than or equal to After.</p>}
      <p>Cutoffs use the publisher’s archive timestamps. FMI first released the December temperatures in January. Using them to build a December forecast would introduce future information.</p>
    </section>
    <div className="monitorColumns"><section className="agentPanel"><p className="mono">Tool activity</p><h2>Source check activity</h2>
      <ol aria-live="polite">{roles.map((role,i)=>{const entry=phases.find(x=>x.role===role);const done=finished||i===0&&evidence||i===1&&partial!==null;
        return <li key={role} data-state={done?"done":entry?"active":"waiting"}><div><b>{role}</b><small>{done?"Complete":entry&&error?"Stopped":entry?"Running":"Waiting"}</small></div>
          <p>{entry?.detail||["Confirm the weather archive with Keenable.","Read release times and file checksums.","Compare the files with the train cohort."][i]}</p>
          {done&&i===0&&<a href={publisher}>FMI source verified</a>}{done&&i===1&&<code>{partial} releases read</code>}{done&&i===2&&<code>Latest source · {coverage(history.at(-1)).label} matched arrivals</code>}</li>})}</ol>
      {prior&&<div className="liveDelta" aria-live="polite"><div><small>Before this check</small><b>Release {prior.version}</b></div>
        <div><small>Incoming release</small><b>{incoming?"Release "+incoming.version:error?"Unavailable":"Waiting for source…"}</b></div>
        {incoming&&<p>{changes(prior,incoming).added.length} added · {changes(prior,incoming).revised.length} changed · {changes(prior,incoming).removed.length} removed</p>}</div>}
      {error&&<p role="alert">{error} The last verified comparison is still available.</p>}
      {finished&&<p className="liveReceipt">{runs[0]?.receipt}</p>}
      <details><summary>Checks on this device ({runs.length})</summary>{runs.length?<ul>{runs.map(r=><li key={r.at}>{dateTime(r.at)} · v{r.latest} · {r.versions} releases</li>)}</ul>:<p>No completed checks yet.</p>}</details>
    </section><section className="timeline"><p className="mono">Finnish Meteorological Institute</p><h2>Release timeline</h2>
      <p className="timelineHelp">Select a release to compare it with its predecessor.</p>
      <div className="timeList">{timeline.map(r=><button type="button" key={r.id} aria-pressed={ordered&&r.id===after?.id} aria-label={"Compare release "+r.version} onClick={()=>compareRelease(r)}>
        <span>v{r.version}</span><b>{r.at.slice(0,10)}</b><small>{Object.keys(r.files).length} files</small></button>)}</div>
    </section></div>
    <section className="railProof"><h2>Inspect the joined arrivals</h2>{available?<><p>The nearest temperature sensor is {weather.distanceKm} km from the railway station. Each match uses the completed hour at or before arrival. One December departure reached Rovaniemi on 1 January, outside this weather file.</p>
      <details><summary>Show all {weather.rows.length} departures</summary><div className="scroll"><table><thead><tr><th>Departure date</th><th>Actual arrival (UTC)</th><th>Delay (s)</th><th>Previous hour (°C)</th></tr></thead><tbody>{weather.rows.map(r=><tr key={r.serviceDate}><td><a href={r.trainSource}>{r.serviceDate}</a></td><td>{dateTime(r.actualUtc)}</td><td>{r.delaySeconds}</td><td>{r.temperatureC??r.status}</td></tr>)}</tbody></table></div></details>
      <p><button onClick={downloadJoined}>Download the joined rows and sources</button></p></>:<p>The After cutoff does not have a verified pair of December weather and station files. Choose a later release to inspect the join.</p>}
      <p><a href={weather.weatherRecord}>FMI measurements and authors · CC BY 4.0</a> · <a href="https://www.digitraffic.fi/en/terms-of-service/">Fintraffic / Digitraffic · CC BY 4.0</a></p>
    </section>
    <section className="railProof"><p className="mono">Creem test order</p><h2>One checkout generated one rail report</h2>
      <p>The verified payment started a 31-row arrival report. The worker checked Fintraffic with Keenable. Replaying the same completed payment created zero additional jobs.</p>
      <p>US$5.00 subtotal + US$1.28 simulated VAT · US$0 charged · 0 model tokens. This order captured the arrival report before weather enrichment.</p>
      <a href="/samples/rail-order-report.json" download>Download the report and test receipt</a></section>
    <section className="monitorNotes"><h2>Historical web evidence</h2><p>Keenable Time Machine can retrieve pages captured by a cutoff. Our account’s access check returned “Feature not enabled.” This timeline uses the publisher’s recorded releases. The train arrivals come from a retrospective snapshot. Checking the weather release date alone cannot establish that an entire training set is free of leakage.</p>
      <p>Standard keyed search is US$0.004 for up to 50 results. Reading 50 archived pages is a separate US$0.20 at the standard rate. <a href="https://docs.keenable.ai/guides/historical-research">Time Machine guide</a> · <a href="https://docs.keenable.ai/pricing">Keenable pricing</a></p>
    </section></div></main>;
}
