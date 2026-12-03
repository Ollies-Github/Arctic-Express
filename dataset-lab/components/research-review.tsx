"use client";
import type {Asset, Kind, Plan, Run} from "../lib/review";
import {lookup, methods} from "../lib/review";

export function PlanReview({plan, onChange, approve, reject, revise}:{
  plan:Plan; onChange:(kind:Kind)=>void; approve:()=>void; reject:()=>void; revise:()=>void;
}){
  const kinds:Kind[] = plan.kind==="refresh"?["refresh"]:["images","catalogues","references","companies"];
  return <section className="planCard" aria-label="Review plan">
    <div className="kicker"><i/> Awaiting your choice</div>
    <h3>{plan.kind==="refresh"?"Rebuild the volume labels?":"What should this run collect?"}</h3>
    <div className="pickGrid">{kinds.map(kind=><button type="button" key={kind} aria-pressed={kind===plan.kind} onClick={()=>onChange(kind)}>
      <b>{methods[kind].label}</b><span>{methods[kind].tool}</span>
    </button>)}</div>
    <p>{methods[plan.kind].detail}</p>
    <dl><dt>{plan.kind==="refresh"?"Source":"Query to send"}</dt><dd>{plan.kind==="refresh"?"OpenNeuro ds000105 · v3.0.0 · run 01":lookup(plan)}</dd></dl>
    <div className="controls"><button type="button" className="primary" onClick={approve}>Approve &amp; run</button><button type="button" onClick={revise}>Revise</button><button type="button" className="quiet" onClick={reject}>Reject</button></div>
  </section>;
}
export function Activity({run,retry}:{run:Run;retry:()=>void}){
  return <section className="activity" aria-label="Tool activity" aria-live="polite">
    <div className="traceTitle"><b>{methods[run.plan.kind].tool}</b><span className={run.status==="running"?"working":""}>{run.status==="running"?"Working…":run.status+" · "+(run.elapsed/1000).toFixed(1)+" s"}</span></div>
    <ol>{run.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
    {run.note&&<p>{run.note}</p>}{run.receipt&&<code>{run.receipt}</code>}
    {run.status==="error"&&<button type="button" onClick={retry}>Review and retry</button>}
  </section>;
}
export type Collection={title:string;kind:Kind;assets:Asset[];query:string;receipt:string;at:string};
export function CandidateReview({batch,selected,choose,download}:{batch:Collection;selected:string[];choose:(url:string)=>void;download:()=>void}){
  return <section className="result candidates">
    <div className="resultHead"><div><small>{methods[batch.kind].tool} · {batch.assets.length} candidates</small><h2>{batch.title}</h2></div>
      <button className="primary" disabled={!selected.length} onClick={download}>Export selected ({selected.length})</button></div>
    <p>{batch.kind==="images"?"Open each original to check the image and licence. Select the records to include in your metadata export.":"Inspect the publisher pages and choose which source records to export."}</p>
    <div className="assets">{batch.assets.map(item=><article key={item.url}>
      {item.thumbnail&&<img src={item.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/>}
      <div><label><input type="checkbox" checked={selected.includes(item.url)} onChange={()=>choose(item.url)}/>{item.title}</label>
      <small>{[item.creator,item.license?.toUpperCase(),new URL(item.url).hostname.replace(/^www\./,"")].filter(Boolean).join(" · ")}</small>
      {item.evidence&&<p>{item.evidence}</p>}<a href={item.url} target="_blank" rel="noreferrer">Inspect original ↗</a></div>
    </article>)}</div>
    {!batch.assets.length&&<p>No candidates matched this search. Try broader wording or another source.</p>}
  </section>;
}
