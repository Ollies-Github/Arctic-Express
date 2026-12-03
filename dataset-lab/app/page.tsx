"use client";
import {useEffect,useRef,useState} from "react";
import atlas from "../lib/atlas.json";
import sources from "../lib/sources.json";
import {nearestSlice} from "../lib/image-match";

type Topic=keyof typeof atlas;
type Msg={role:string;text:string};
import {lookup, methods, proposal, type Plan, type Run} from "../lib/review";
import {CustomDataset} from "../components/custom-dataset";
import {Activity, CandidateReview, PlanReview, type Collection} from "../components/research-review";
const releasePage="/releases/haxby-faces";
function saveJson(name:string,value:unknown){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  const link=document.createElement("a"); link.href=url; link.download=name; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
const titles={fmri:"Visual stimulus fMRI",county:"Air quality & asthma",rail:"Rovaniemi train arrivals"};
const details={fmri:"Haxby object viewing · participant 1 · run 01",county:"Alabama counties · EPA and CDC · 2022",rail:"Train 265 · Digitraffic · December 2025"};
const actions={fmri:"Only faces",county:"Only full-year coverage",rail:"Only over 15 minutes late"};
const choices={fmri:["all","face","cat","house","bottle","chair","shoe","scissors","scrambledpix","unannotated"],county:["all","365 days"],rail:["all","over 15 min"]};
const defaults="Local snapshot · 0 provider calls · 0 model tokens · US$0";
export default function Home(){
  const [topic,T]=useState<Topic>("fmri"),[filter,F]=useState("all"),[vols,V]=useState(atlas.fmri),[view,I]=useState(19);
  const [chat,C]=useState<Msg[]>([]),[query,Q]=useState(""),[cost,K]=useState(defaults);
  const [busy,B]=useState(false),[imgNote,N]=useState(""),[ready,Y]=useState(false),[origin,O]=useState("Saved publisher snapshot");
  const [plan,setPlan]=useState<Plan|null>(null),[run,setRun]=useState<Run|null>(null);
  const [batch,setBatch]=useState<Collection|null>(null),[selected,setSelected]=useState<string[]>([]),[research,setResearch]=useState(false);
  const [custom,setCustom]=useState(false);
  const [editing,setEditing]=useState(false);
  const lock=useRef(false),input=useRef<HTMLTextAreaElement>(null);
  const file=useRef<HTMLInputElement>(null),log=useRef<HTMLDivElement>(null);
  useEffect(()=>{try{const v=JSON.parse(sessionStorage.getItem("atlas-test-v1")||"null");if(v && Object.hasOwn(titles,v.topic)){T(v.topic);F(v.filter);C(v.chat);I(v.view);K(v.cost);if(v.vols)V(v.vols);O(v.origin||"Saved publisher snapshot");setPlan(v.plan||null);setBatch(v.batch||null);setResearch(Boolean(v.research&&v.batch));setSelected(v.selected||[]);if(v.run)setRun(v.run.status==="running"?{...v.run,status:"interrupted",note:"This page was reloaded before the result arrived."}:v.run)}}catch{}Y(true)},[]);
  useEffect(()=>{if(ready)sessionStorage.setItem("atlas-test-v1",JSON.stringify({topic,filter,chat,view,cost,vols,origin,plan,run,batch,research,selected}));if(log.current)log.current.scrollTop=log.current.scrollHeight},[ready,topic,filter,chat,view,cost,vols,origin,plan,run,batch,research,selected]);
  const rows=topic==="fmri"?vols.filter(r=>filter==="all"||(filter==="unannotated"?!r.events.length:r.events.some(e=>e.stimulus===filter))):topic==="county"?atlas.county.filter(r=>filter==="all"||r.days_with_aqi===365):atlas.rail.filter(r=>filter==="all"||r.delay_seconds>900);
  function message(role:string,text:string){C(v=>[...v,{role,text}].slice(-30))}
  function select(t:Topic,f="all"){K(defaults);setCustom(false);T(t);F(f);setResearch(false);N("");if(t==="fmri"&&f!=="all"){const i=vols.findIndex(r=>f==="unannotated"?!r.events.length:r.events.some(e=>e.stimulus===f));if(i>=0)I(i)}}
  function reject(){
    if(!plan)return;
    const note="Request dismissed before any provider call.";
    setRun({plan,steps:[],status:"rejected",started:Date.now(),elapsed:0,receipt:"0 calls · 0 model tokens · US$0",note});
    K("Plan rejected · 0 provider calls · 0 model tokens · US$0");setPlan(null);setEditing(false);Q("");message("Lab",note);
  }
  function revise(){
    if(!plan)return;
    setEditing(true);Q(plan.kind==="refresh"?plan.brief:plan.terms);input.current?.focus();
  }
  async function approve(){
    if(!plan||lock.current)return;
    const active=plan;
    const started=Date.now();
    lock.current=true;B(true);setPlan(null);setEditing(false);Q("");
    setRun({plan:active,started,elapsed:0,steps:["Request approved"],status:"running",receipt:"",note:""});
    const progress=(step:string)=>setRun(r=>r?{...r,steps:[...r.steps,step],elapsed:Date.now()-started}:r);
    const action=active.kind==="catalogues"||active.kind==="references"?"discover":active.kind;
    try{
      const response=await fetch("/api/research",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,query:lookup(active),stream:true})});
      if(!response.ok||!response.body)throw Error("The request could not start. Review the query and retry.");
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending="",finished=false;
      while(true){
        const {done,value}=await reader.read();if(done)break;
        pending+=value;const lines=pending.split("\n");pending=lines.pop()||"";
        for(const line of lines){
          if(!line)continue;
          const item=JSON.parse(line);
          if(item.event==="stage"){progress(item.label);continue}
          if(item.event==="error")throw Error(item.message);
          if(item.event!=="result")continue;
          const data=item.data;
          let note="";
          if(action==="refresh"){
            select("fmri");V(data.rows);O("Keenable refresh · "+new Date(data.at).toLocaleString());
            note="Joined "+data.rows.length+" volume windows. Select a stimulus to export a subset.";
          }else{
            setBatch({title:active.terms,kind:active.kind,assets:data.hits,query:lookup(active),receipt:data.receipt,at:new Date().toISOString()});
            setSelected([]);setResearch(true);
            note=data.hits.length+" candidate records ready for review.";
          }
          K(data.receipt);message("Lab",note);
          setRun(r=>r?{...r,status:"complete",steps:[...r.steps,"Wrote results to the workspace"],elapsed:Date.now()-started,receipt:data.receipt,note}:r);finished=true;
        }
      }
      if(!finished)throw Error("The source connection closed before returning results.");
    }catch(e){
      const note=e instanceof Error?e.message:"The source did not return results.";
      K("Provider charge unverified for this request");message("Lab",note);
      setRun(r=>r?{...r,status:"error",note,elapsed:Date.now()-started}:r);
    }finally{lock.current=false;B(false)}
  }
  async function ask(raw:string){
    const text=raw.trim();if(!text||busy)return;Q("");message("You",text);
    const s=text.toLowerCase().replace(/[?.!]+$/,"");
    if(/indonesi(a|an)|bahasa/.test(s)&&/claim|klaim|insurance|asuransi/.test(s)){setPlan(null);setCustom(true);setEditing(false);return}
    if(plan){
      if(!editing && /^(yes|approve|approve and run|run it)$/.test(s)){await approve();return}
      if(!editing && /^(no|reject|cancel|not now)$/.test(s)){reject();return}
      const updated=proposal(text);
      if(plan.kind==="refresh"||editing){setPlan({...updated,kind:editing&&plan.kind!=="refresh"?plan.kind:updated.kind})}
      else{setPlan({...plan,change:text})}
      setEditing(false);message("Lab","Updated the proposed request. Review it before running.");return;
    }
    if(/^(?:what did (?:it|this) cost|show (?:api )?usage|show receipt|(?:show )?token usage(?: and cost)?|how many tokens(?: did (?:it|this) use)?)$/.test(s)){message("Lab",cost);return}
    if(/^(refresh( the)? (fmri|mri)( join)?|rebuild the join)$/.test(s)){setPlan(proposal(text));return}
    if(/^(show all|reset filter|all rows)$/.test(s)){select(topic);message("Lab","Showing every row in "+titles[topic]+".");return}
    const label=s.match(/^(?:show |keep |find )?(?:only |just )?(faces?|cats?|houses?|bottles?|chairs?|shoes?|scissors|scrambledpix|unannotated)(?: volumes?)?$/)?.[1];
    if(label){const f=label==="scissors"?label:label.replace(/s$/,"");select("fmri",f);message("Lab","Selected "+vols.filter(r=>f==="unannotated"?!r.events.length:r.events.some(e=>e.stimulus===f)).length+" volume windows for "+f+".");return}
    if(s==="only full-year coverage" || s==="only over 15 minutes late"){const county=s.includes("year");select(county?"county":"rail",county?"365 days":"over 15 min");message("Lab",county?"Kept counties with 365 days of AQI observations.":"Kept measured arrival delays strictly above 900 seconds.");return}
    const local=Object.entries(titles).find(([,title])=>title.toLowerCase()===s);
    if(local){select(local[0] as Topic);message("Lab","Loaded "+local[1]+".");return}
    setPlan(proposal(text));
  }
  async function match(blob:Blob){B(true);try{const i=await nearestSlice(blob);select("fmri");I(i);N("Closest by normalized pixel correlation: "+vols[i].id+". Comparison is limited to this run’s 121 axial previews.");K("Image compared on this device · 0 provider calls · 0 model tokens · US$0")}catch(e){N(e instanceof Error?e.message:"Could not read the image.")}finally{B(false)}}
  function download(){saveJson(topic+"-report.json",{collection:titles[topic],filter,source_state:topic==="fmri"?origin:"Saved publisher snapshot",sources:sources[topic],rows})}
  const pendingPlan=plan||(run?.status==="running"?run.plan:null);
  const exploring=pendingPlan?.kind==="refresh"?null:pendingPlan;
  const subject=exploring?exploring.terms:research&&batch?batch.title:titles[topic];
  const showScan=!exploring&&!research&&topic==="fmri";
  return <main><header><b><span className="brandmark" aria-hidden="true">≋</span> Arctic Dataset Lab</b><nav aria-label="Research tools"><a className="releaseNav" href="/monitor">Source monitor ↗</a><a className="releaseNav" href={releasePage}>US$5 dataset ↗</a></nav></header>
   <div className="hero"><div><p>{custom?"Customer dataset":exploring?"Dataset request":research&&batch?methods[batch.kind].label:details[topic]}</p><h1>{custom?"Made to order":subject}</h1></div>
   <nav aria-label="Collections">{(Object.keys(titles) as Topic[]).map(t=><button key={t} aria-pressed={!custom&&!exploring&&!research&&t===topic} onClick={()=>select(t)} disabled={busy}>{t==="fmri"?"fMRI":t==="rail"?"Rail":"Air quality"}</button>)}{batch&&<button disabled={busy} aria-pressed={research} onClick={()=>{setCustom(false);setResearch(true)}}>Latest search</button>}</nav></div>
   <div hidden={!custom}><CustomDataset close={()=>setCustom(false)}/></div>
   <div hidden={custom}><div className="grid"><section className="chat"><div className="sectionTop"><h2>Dataset chat</h2><span className="indicator">Workspace</span></div>
   <div ref={log} className="log" aria-live="polite">{chat.map((m,i)=><div key={i}><strong>{m.role}</strong>{m.text}</div>)}</div>
   {plan&&<PlanReview plan={plan} onChange={kind=>setPlan({...plan,kind})} approve={approve} reject={reject} revise={revise}/>}
   {run&&!plan&&<Activity run={run} retry={()=>setPlan(run.plan)}/>}
   <form onSubmit={e=>{e.preventDefault();ask(query)}}><label htmlFor="question">{plan?"Change this request":"Describe your dataset"}</label><textarea ref={input} id="question" maxLength={620} value={query} onChange={e=>Q(e.target.value)} placeholder={plan?"Change the source, subject or keywords…":"Which records do you need?"}/><button className="primary" disabled={busy||!query.trim()}>{busy?"Working…":plan?"Update request":"Review request"}</button></form>
   {!plan&&<div className="chips">{[actions[topic],"Refresh fMRI join","Make a dataset on brown cats","Classify Indonesian insurance claims","Find YC companies that produce labelled robotics data","What did it cost?"].map(q=><button key={q} disabled={busy} onClick={()=>ask(q)}>{q}</button>)}</div>}
   <small>Latest operation</small><p className="receipt">{cost}</p></section>
   <section className="viewer">{showScan?<><div className="sectionTop"><h2>Slice inspector</h2><code>AXIAL</code></div><div className="scan"><div role="img" aria-label={"Axial fMRI slice "+vols[view].id} style={{backgroundPosition:(view%11)*10+"% "+Math.floor(view/11)*10+"%"}}/></div>
   <div className="caption"><b>{vols[view].id}</b><span>{vols[view].anchor} s · {vols[view].value}</span></div>
   <input aria-label="Volume" type="range" min="0" max="120" value={view} onChange={e=>I(Number(e.target.value))}/>
   <div className="chips"><button disabled={busy} onClick={()=>file.current?.click()}>Compare an image</button><button disabled={busy} onClick={async()=>{try{const r=await fetch("/example-volume.png");if(!r.ok)throw Error();await match(await r.blob())}catch{N("Sample unavailable.")}}}>Try sample image</button></div>
   <input hidden ref={file} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)match(f);e.target.value=""}}/><p className="hint" role="status">{imgNote||"PNG, JPEG or WebP. Your image stays in this browser."}</p></>:<><div className="sectionTop"><h2>{exploring?"Proposed source":research?"Review selection":"Collection summary"}</h2></div>
   <div className="scope">{exploring?<><small>Provider</small><h3>{methods[exploring.kind].tool}</h3><p>{methods[exploring.kind].detail}</p><small>Request</small><p>{lookup(exploring)}</p></>:research&&batch?<><small>Selected / candidates</small><h3>{selected.length} / {batch.assets.length}</h3><p>{batch.title}</p><small>Retrieved</small><p>{new Date(batch.at).toLocaleString()}</p></>:<><small>Matching records</small><h3>{rows.length}</h3><p>{details[topic]}</p></>}</div></>}</section></div>
   {exploring?null:research&&batch?<CandidateReview batch={batch} selected={selected} choose={url=>setSelected(prev=>prev.includes(url)?prev.filter(u=>u!==url):[...prev,url])} download={()=>saveJson("selected-records.json",{...batch,assets:batch.assets.filter(a=>selected.includes(a.url)),review:"User-selected source metadata"})}/>:<section className="result"><div className="resultHead"><div><small>{topic==="fmri"?origin:"Saved publisher snapshot"}</small><h2>{rows.length} matching records</h2></div><label>Filter <select value={filter} onChange={e=>select(topic,e.target.value)}>{choices[topic].map(f=><option key={f}>{f}</option>)}</select></label><button onClick={download}>Export JSON</button></div>
   <div className="scroll"><table><thead><tr>{(topic==="fmri"?["Volume","Window start (s)","Stimulus"]:topic==="county"?["County FIPS","County","Adult asthma (%)","Median AQI"]:["Service date","Station","Arrival delay (s)"]).map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{row.id}</td><td>{row.anchor}</td><td>{"delay_seconds" in row?row.delay_seconds:row.value}</td>{"median_aqi" in row&&<td>{row.median_aqi}</td>}</tr>)}</tbody></table></div><details><summary>Publisher sources</summary><ul>{sources[topic].map(u=><li key={u}><a href={u} target="_blank" rel="noreferrer">{u}</a></li>)}</ul></details></section>}
   </div>{!custom&&!research&&!exploring&&topic==="fmri"&&<footer><div><small>Fixed dataset release</small><b>Haxby fMRI · Face stimulus windows</b><p>Inspect a row, recheck the labels and see what the US$5 file includes.</p></div><a href={releasePage}>Review the dataset ↗</a></footer>}</main>
}
