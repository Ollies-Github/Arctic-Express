"use client";
import type {Asset, Kind, Plan, Run} from "../lib/review";
import {canUseHaxby, lookup, methods} from "../lib/review";

import {builderLink} from "../lib/builder-brief";

export function PlanReview({plan, onChange, approve, reject, revise}:{
  plan:Plan; onChange:(kind:Kind)=>void; approve:()=>void; reject:()=>void; revise:()=>void;
}){
  const kinds:Kind[] = canUseHaxby(plan.brief) ? ["refresh","catalogues"] : ["images","catalogues","references","companies"];
  const rebuild=plan.kind==="refresh";
  return <section className="planCard" aria-label="Review plan">
    <div className="eyebrow">Proposed run</div>
    <h2>{rebuild? "Join scan windows to stimulus labels" : "Choose what to collect"}</h2>
    <p>{rebuild ? "Use the Haxby object-viewing experiment, participant 1, run 01. The labels identify what appeared on screen." : methods[plan.kind].detail}</p>
    <div className="pickGrid" role="group" aria-label="Source method">{kinds.map(kind=><button type="button" key={kind} aria-pressed={kind===plan.kind} onClick={()=>onChange(kind)}>
      {kind==="refresh"?"Use Haxby run 01":methods[kind].label}
    </button>)}</div>
    <dl><dt>{rebuild ? "Output" : "Query"}</dt><dd>{rebuild ? (plan.stimulus ? "Windows overlapping the "+plan.stimulus+" stimulus" : "All 121 volume windows with overlapping events") : lookup(plan)}</dd></dl>
    <div className="controls"><button type="button" className="primary" onClick={approve}>Approve &amp; run</button><button type="button" onClick={revise}>Revise</button><button type="button" className="quiet" onClick={reject}>Reject</button></div>
    <a className="buildFromSource" href={builderLink(plan.brief)}>Customize the join and review individual rows →</a>
  </section>;
}
const statusText={running:"Running",complete:"Complete",rejected:"Rejected",interrupted:"Interrupted",error:"Stopped"};
function stageRole(step:string,kind:Kind){
  if(step==="Request approved")return "You";
  if(/joining|timing/i.test(step))return "Label join";
  if(/wrote|preparing/i.test(step))return "Workspace";
  return methods[kind].tool;
}
export function Activity({run,retry}:{run:Run;retry:()=>void}){
  return <section className="activity" aria-label="Tool activity" aria-live="polite">
    <div className="traceTitle"><div><span className="eyebrow">Tool activity</span><h2>{methods[run.plan.kind].tool}</h2></div>
      <span className={"statusPill "+run.status}>{statusText[run.status]}{run.status!=="running"&&run.status!=="rejected"?" · "+(run.elapsed/1000).toFixed(1)+" s":""}</span></div>
    {run.steps.length>0&&<ol>{run.steps.map((step,i)=><li data-current={i===run.steps.length-1&&run.status==="running"} key={i}><b>{stageRole(step,run.plan.kind)}</b><span>{step}</span></li>)}</ol>}
    {run.comparison&&<div className="joinCounts" aria-label="Before and after the join">
      <div><small>Before · all windows</small><strong>{run.comparison.source}</strong></div>
      <div><small>After · {run.comparison.label}</small><strong>{run.comparison.selected??(run.status==="running"?"Pending":"Unavailable")}</strong></div>
    </div>}
    {run.note&&<p>{run.note}</p>}
    {run.status==="complete"&&<a href="#collection-records">Inspect the result</a>}
    {(run.status==="error"||run.status==="interrupted")&&<button type="button" onClick={retry}>Review and retry</button>}
  </section>;
}
export type Collection={title:string;kind:Kind;assets:Asset[];query:string;receipt:string;at:string};
export function CandidateReview({batch,selected,choose,download}:{batch:Collection;selected:string[];choose:(url:string)=>void;download:()=>void}){
  return <section className="result candidates" id="collection-records">
    <div className="resultHead"><div><small>{methods[batch.kind].tool} · {batch.assets.length} candidates</small><h2>{batch.title}</h2></div>
      <button className="primary" disabled={!selected.length} onClick={download}>Export selected ({selected.length})</button></div>
    <p>{batch.kind==="images"?"Open the originals to check the image and licence. Select the records to include in your metadata file.":"Inspect the publisher pages and choose which source records to export."}</p>
    <div className="assets">{batch.assets.map(item=><article key={item.url}>
      {item.thumbnail&&<img src={item.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
      <div><label><input type="checkbox" checked={selected.includes(item.url)} onChange={()=>choose(item.url)}/>{item.title}</label>
      <small>{[item.creator,item.license?.toUpperCase(),new URL(item.url).hostname.replace(/^www\./,"")].filter(Boolean).join(" · ")}</small>
      {item.evidence&&<p>{item.evidence}</p>}<a href={item.url} target="_blank" rel="noreferrer">Inspect original</a></div>
    </article>)}</div>
    {!batch.assets.length&&<p>No candidates matched this search. Try broader wording or another source.</p>}
  </section>;
}
