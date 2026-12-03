"use client";
import {useEffect,useRef,useState} from "react";
import atlas from "../lib/atlas.json";
import sources from "../lib/sources.json";
import {LabNavigation} from "../components/lab-navigation";
import { MuseumInspector, MuseumRecords } from "../components/museum-workspace";
import { museumRows } from "../lib/museum-join";
import {VolumeInspector} from "../components/volume-inspector";
import {CollectionInspector} from "../components/collection-inspector";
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
  const [museumActive,setMuseumActive]=useState(true);
  const [workId,setWorkId]=useState(museumRows[0].objectId);
  const [editing,setEditing]=useState(false);
  const lock=useRef(false),input=useRef<HTMLTextAreaElement>(null);
  const file=useRef<HTMLInputElement>(null),log=useRef<HTMLDivElement>(null);
  useEffect(()=>{try{const v=JSON.parse(sessionStorage.getItem("atlas-test-v1")||"null");if(v && Object.hasOwn(titles,v.topic)){setMuseumActive(v.museumActive === true);if(museumRows.some(w=>w.objectId===v.workId))setWorkId(v.workId);T(v.topic);F(choices[v.topic as Topic].includes(v.filter)?v.filter:"all");C(Array.isArray(v.chat)?v.chat:[]);I(Number.isInteger(v.view)&&v.view>=0&&v.view<121?v.view:19);K(v.cost||defaults);if(v.vols)V(v.vols);O(v.origin||"Saved publisher snapshot");setPlan(v.plan||null);setBatch(v.batch||null);setResearch(Boolean(v.research&&v.batch));setSelected(v.selected||[]);if(v.run)setRun(v.run.status==="running"?{...v.run,status:"interrupted",note:"This page was reloaded before the result arrived."}:v.run)}}catch{}
    const url = new URL(window.location.href);
    const brief = url.searchParams.get("brief")?.trim().slice(0,620);
    if (brief) {
      setPlan({...proposal(brief),kind:"catalogues"});setEditing(false);setRun(null);setResearch(false);Q("");
      C(previous=>[...previous,{role:"You",text:brief}].slice(-30));
      url.searchParams.delete("brief");history.replaceState(null,"",url);
    }
    Y(true)},[]);
  useEffect(()=>{if(ready){try{sessionStorage.setItem("atlas-test-v1",JSON.stringify({museumActive,workId,topic,filter,chat,view,cost,vols,origin,plan,run,batch,research,selected}));}catch{/* The session can continue when browser storage is full. */}}if(log.current)log.current.scrollTop=log.current.scrollHeight},[ready,museumActive,workId,topic,filter,chat,view,cost,vols,origin,plan,run,batch,research,selected]);
  const rows=topic==="fmri"?vols.filter(r=>filter==="all"||(filter==="unannotated"?!r.events.length:r.events.some(e=>e.stimulus===filter))):topic==="county"?atlas.county.filter(r=>filter==="all"||r.days_with_aqi===365):atlas.rail.filter(r=>filter==="all"||r.delay_seconds>900);
  function message(role:string,text:string){C(v=>[...v,{role,text}].slice(-30))}
  function select(t:Topic,f="all"){setMuseumActive(false);K(defaults);setCustom(false);T(t);F(f);setResearch(false);N("");if(t==="fmri"&&f!=="all"){const i=vols.findIndex(r=>f==="unannotated"?!r.events.length:r.events.some(e=>e.stimulus===f));if(i>=0)I(i)}}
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
    const comparison=active.kind==="refresh"?{source:vols.length,selected:null,label:active.stimulus?active.stimulus+" windows":"Joined windows"}:undefined;
    setRun({plan:active,started,elapsed:0,steps:["Request approved"],status:"running",receipt:"",note:"",comparison});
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
          let joinedCounts:Run["comparison"];
          if(action==="refresh"){
            const stimulus=active.stimulus||"all";
            select("fmri",stimulus);V(data.rows);O("Publisher files checked "+new Date(data.at).toLocaleString());
            const matching=(data.rows as typeof vols).filter(row=>stimulus==="all"||row.events.some(event=>event.stimulus===stimulus));
            joinedCounts={source:data.rows.length,selected:matching.length,label:stimulus==="all"?"Joined windows":stimulus+" windows"};
            if(matching.length)I(Number(matching[0].id.slice(4))-1);
            note="Joined "+data.rows.length+" volume windows to the event log. "+(stimulus==="all"?"All windows are available to export.":matching.length+" windows overlap the "+stimulus+" stimulus.");
          }else{
            setBatch({title:active.terms,kind:active.kind,assets:data.hits,query:lookup(active),receipt:data.receipt,at:new Date().toISOString()});
            setSelected([]);setResearch(true);
            note=data.hits.length+" candidate records ready for review.";
          }
          K(data.receipt);message("Lab",note);
          setRun(r=>r?{...r,comparison:joinedCounts,status:"complete",steps:[...r.steps,"Wrote results to the workspace"],elapsed:Date.now()-started,receipt:data.receipt,note}:r);finished=true;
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
      const revision=editing?text:plan.brief+" "+text;
      const updated=proposal(revision);
      if(plan.kind==="refresh" && /^(?:only |just |keep )?(?:faces?|cats?|houses?|bottles?|chairs?|shoes?|scissors)$/i.test(text)){
        setPlan(proposal("Label Haxby fMRI windows for "+text));
      }else if(editing||plan.kind==="refresh"){setPlan(updated)}
      else{setPlan({...plan,change:text})}
      setEditing(false);message("Lab","Updated the proposed request. Review it before running.");return;
    }
    if(/^(?:what did (?:it|this) cost|show (?:api )?usage|show receipt|(?:show )?token usage(?: and cost)?|how many tokens(?: did (?:it|this) use)?)$/.test(s)){message("Lab",cost);return}
    if(/^(refresh( the)? (fmri|mri)( join)?|rebuild the join)$/.test(s)){setPlan(proposal(text));return}
    if(/^(show all|reset filter|all rows)$/.test(s)){if(museumActive&&!research){message("Lab","Showing all five architectural works in the MoMA sample.");return}select(topic);message("Lab","Showing every row in "+titles[topic]+".");return}
    const label=s.match(/^(?:show |keep |find )?(?:only |just )?(faces?|cats?|houses?|bottles?|chairs?|shoes?|scissors|scrambledpix|unannotated)(?: volumes?)?$/)?.[1];
    if(label){const f=label==="scissors"?label:label.replace(/s$/,"");select("fmri",f);message("Lab","Selected "+vols.filter(r=>f==="unannotated"?!r.events.length:r.events.some(e=>e.stimulus===f)).length+" volume windows for "+f+".");return}
    if(s==="only full-year coverage" || s==="only over 15 minutes late"){const county=s.includes("year");select(county?"county":"rail",county?"365 days":"over 15 min");message("Lab",county?"Kept counties with 365 days of AQI observations.":"Kept measured arrival delays strictly above 900 seconds.");return}
    if(/^(?:show |open |check )?(?:source monitor|what changed|release history|weather releases)$/.test(s)){
      window.location.assign("/monitor");return;
    }
    const local=Object.entries(titles).find(([,title])=>title.toLowerCase()===s);
    if(local){select(local[0] as Topic);message("Lab","Loaded "+local[1]+".");return}
    setPlan(proposal(text));
  }
  async function match(blob:Blob){B(true);try{const i=await nearestSlice(blob);select("fmri");I(i);N("Closest axial image by pixel correlation · "+vols[i].id+". Comparison is limited to this run’s 121 axial previews.");K("Image compared on this device · 0 provider calls · 0 model tokens · US$0")}catch(e){N(e instanceof Error?e.message:"Could not read the image.")}finally{B(false)}}
  function download(){saveJson(topic+"-report.json",{collection:titles[topic],filter,source_state:topic==="fmri"?origin:"Saved publisher snapshot",sources:sources[topic],rows})}
  const pendingPlan=plan||(run?.status==="running"?run.plan:null);
  const exploring=pendingPlan?.kind==="refresh"?null:pendingPlan;
  const showMuseum=museumActive && !pendingPlan && !research;
  const showScan=!showMuseum&&!exploring&&!research&&topic==="fmri";
  const activeVolume=vols[view]??vols[0];
  const volumeRows=topic==="fmri"?vols.filter(r=>filter==="all"||(filter==="unannotated"?!r.events.length:r.events.some(e=>e.stimulus===filter))):[];
  const observations=topic==="rail"?atlas.rail.filter(r=>filter==="all"||r.delay_seconds>900).map(r=>({id:r.id,name:r.id,value:r.delay_seconds/60,label:(r.delay_seconds/60).toFixed(1)+" min",href:r.source})):
    topic==="county"?atlas.county.filter(r=>filter==="all"||r.days_with_aqi===365).map(r=>({id:r.id,name:r.anchor,value:r.value,label:r.value.toFixed(1)+"%",href:r.source})):[];
  const examples=[
    {label:"Find ocean data", ask:"Find public datasets of hourly ocean temperature by buoy station"},
    {label:"Label MRI scans", ask:"Give me labelled fMRI data for face stimuli"},
    {label:"Find image data", ask:"Make a dataset on brown cats"},
    {label:"Route insurance claims", ask:"Classify Indonesian insurance claims"},
  ];
  function openCollection(t:Topic){
    setPlan(null);setRun(null);setEditing(false);Q("");select(t);
  }
  function openMuseum(){
    setPlan(null);setRun(null);setEditing(false);Q("");setCustom(false);setResearch(false);
    setMuseumActive(true);K(defaults);
  }
  function showCandidates(){setCustom(false);setPlan(null);setRun(null);setEditing(false);Q("");setResearch(true);if(batch)K(batch.receipt);}
  return <main className="lab workspace"><LabNavigation active="workspace"/>
    <div id="lab-content" tabIndex={-1}>
      {custom&&<div className="pageIntro"><p className="eyebrow">Custom dataset</p><h1>Review the labels</h1></div>}
      <div hidden={!custom}><CustomDataset close={()=>setCustom(false)}/></div>
      <div hidden={custom}>
        <div className="deskGrid">
          <div className="deskWork">
            <div className="deskIntro"><p className="eyebrow"><span className="sectionMark" aria-hidden="true"/>Dataset workspace</p>
              <h1>What dataset<br/> do you need?</h1>
              <p className="workspaceDeck">Describe what one row should contain, or join two CSV files you already have. Inspect the matches and their sources.</p>
            </div>
            {chat.length>0&&<div className="log" ref={log} aria-live="polite">{chat.map((m,i)=><div key={i}><strong>{m.role==="You"?"You":"Dataset Lab"}</strong><span>{m.text}</span></div>)}</div>}
            {plan&&<PlanReview plan={plan} onChange={kind=>setPlan({...plan,kind})} approve={approve} reject={reject} revise={revise}/>}
            {run&&!plan&&<Activity run={run} retry={()=>setPlan(run.plan)}/>}
            <form className="composer" onSubmit={e=>{e.preventDefault();void ask(query);}}>
              <label htmlFor="question">{plan?"Change this request":"Dataset brief"}</label>
              <textarea ref={input} id="question" maxLength={620} rows={2} value={query} onChange={e=>Q(e.target.value)}
                onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==="Enter"){e.preventDefault();void ask(query);}}}
                placeholder={plan?"Change the source, subject or labels…":"e.g. Find hourly sea temperatures and the stations that measured them"}/>
              <div className="composeActions"><span>{plan?"Ready for your review":busy?"A run is in progress":"You approve each run"}</span>
                <button className="primary" disabled={busy||!query.trim()}>{busy?"Working…":plan?"Update request":"Review request"}</button></div>
            </form>
            <nav className="workspacePaths" aria-label="Dataset starting points"><a href="/builder?pair=custom">Join my own CSV files</a><a href="/shop">Browse datasets</a></nav>
            {!plan&&<div className="exampleList">{examples.map(x=><button key={x.label} disabled={busy} onClick={()=>void ask(x.ask)}>{x.label}</button>)}</div>}
            {!plan&&<details className="moreActions"><summary>More workspace actions</summary><div className="chips">
              {[...(showMuseum?[]:[actions[topic]]),"Refresh fMRI join","Find YC companies that produce labelled robotics data","What did it cost?"].map(q=><button type="button" key={q} disabled={busy} onClick={()=>void ask(q)}>{q}</button>)}
            </div></details>}
          </div>
          {showMuseum?<MuseumInspector selected={workId} choose={setWorkId}/>:showScan?<section className="viewer scanner" aria-label="Volume inspector">
            <div className="viewerHeading"><div><p className="eyebrow">OpenNeuro · Haxby run 01</p><h2>Volume inspector</h2></div><i className="stackMark" aria-hidden="true"/></div>
            <VolumeInspector index={view} id={activeVolume.id} start={activeVolume.anchor} stimulus={activeVolume.value}/>
            <div className="scrubber"><label htmlFor="volume-range">Volume <b>{activeVolume.id.slice(4)}</b></label><span>{volumeRows.length} {filter==="all"?"in run":"matching"}</span>
             <input id="volume-range" aria-label="Volume" type="range" min="0" max={Math.max(0,volumeRows.length-1)} value={Math.max(0,volumeRows.findIndex(v=>v.id===activeVolume.id))} onChange={e=>{const v=volumeRows[Number(e.target.value)];if(v)I(Number(v.id.slice(4))-1);}}/>
            </div>
            <details className="compareImage" open={imgNote?true:undefined}><summary>Compare an image</summary>
              <div className="chips"><button disabled={busy} onClick={()=>file.current?.click()}>Choose image</button>
                <button disabled={busy} onClick={async()=>{try{const r=await fetch("/example-volume.png");if(!r.ok)throw Error();await match(await r.blob());}catch{N("Sample unavailable.");}}}>Try sample image</button></div>
              <input hidden ref={file} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)void match(f);e.target.value="";}}/>
              <p className="hint" role="status">{imgNote||"Compare a PNG, JPEG or WebP to the 121 axial previews on this device."}</p>
            </details>
          </section>:exploring||research?<section className="viewer evidenceViewer">
            <div className="viewerHeading"><div><p className="eyebrow">{exploring?"Proposed source":"Research results"}</p><h2>{exploring?methods[exploring.kind].tool:"Selection inspector"}</h2></div></div>
            {exploring?<div className="sourceScope"><small>Source method</small><h3>{methods[exploring.kind].label}</h3><p>{methods[exploring.kind].detail}</p><small>Proposed query</small><p className="queryText">{lookup(exploring)}</p></div>:
              batch&&<div className="sourceScope"><h3>{selected.length}<span> / {batch.assets.length}</span></h3><p>Source records selected for export</p><small>Request</small><p>{batch.title}</p><a className="lightLink" href="#collection-records">Review the candidates</a></div>}
          </section>:<CollectionInspector rail={topic==="rail"} observations={observations}/>}
        </div>
        <div className="operationReceipt"><span>Latest operation</span><p>{cost}</p>{!museumActive&&!research&&!exploring&&topic==="fmri"&&<a href={releasePage+"#usage"}>MRI build receipt</a>}</div>
        <div className="collectionHeading"><div><p className="eyebrow">Saved collections</p><h2>Collection records</h2></div>
          <div className="collectionTabs" role="group" aria-label="Collections"><button type="button" aria-pressed={showMuseum} disabled={busy} onClick={openMuseum}>Museum art<span>{museumRows.length}</span></button>{(Object.keys(titles) as Topic[]).map(t=><button type="button" key={t} aria-pressed={!showMuseum&&!exploring&&!research&&t===topic} onClick={()=>openCollection(t)} disabled={busy}>{t==="fmri"?"fMRI":t==="rail"?"Rail arrivals":"Air quality"}<span>{atlas[t].length}</span></button>)}
          {batch&&<button type="button" aria-pressed={research&&!exploring} disabled={busy} onClick={showCandidates}>Latest search</button>}</div>
        </div>
        {showMuseum?<MuseumRecords selected={workId} choose={setWorkId}/>:exploring?<div className="emptyCollection">Review the proposed run to collect candidate records.</div>:research&&batch?<CandidateReview batch={batch} selected={selected} choose={url=>setSelected(prev=>prev.includes(url)?prev.filter(u=>u!==url):[...prev,url])} download={()=>saveJson("selected-records.json",{...batch,assets:batch.assets.filter(a=>selected.includes(a.url)),review:"User-selected source metadata"})}/>:
        <section className="result" id="collection-records"><div className="resultHead"><div><small>{details[topic]}</small><h3>{rows.length} {topic==="fmri"?"volume windows":topic==="rail"?"departures":"counties"}</h3></div>
          <label>Filter <select value={filter} onChange={e=>select(topic,e.target.value)}>{choices[topic].map(f=><option key={f} value={f}>{f==="all"?"All records":f}</option>)}</select></label><button onClick={download}>Export JSON</button></div>
          <div className="scroll" tabIndex={0} role="region" aria-label="Collection rows"><table><thead><tr>{(topic==="fmri"?["Volume","Window start (s)","Stimulus"]:topic==="county"?["County FIPS","County","Adult asthma (%)","Median AQI"]:["Service date","Station","Arrival delay (s)"]).map(x=><th key={x} scope="col">{x}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.id} data-selected={topic==="fmri"&&row.id===activeVolume.id}>
            <td>{topic==="fmri"?<button type="button" className="rowPick" aria-pressed={row.id===activeVolume.id} aria-label={"Inspect "+row.id} onClick={()=>I(Number(row.id.slice(4))-1)}>{row.id}</button>:row.id}</td><td>{row.anchor}</td><td>{"delay_seconds" in row?row.delay_seconds:row.value}</td>{"median_aqi" in row&&<td>{row.median_aqi}</td>}</tr>)}</tbody></table></div>
          <details className="publisherLinks"><summary>Publisher sources</summary><p>{topic==="fmri"?origin:"Saved publisher snapshot"}</p><ul>{sources[topic].map(u=><li key={u}><a href={u} target="_blank" rel="noreferrer">{u}</a></li>)}</ul></details>
        </section>}
        {!showMuseum&&!research&&!exploring&&topic==="fmri"&&<footer className="releaseStrip"><div><small>Fixed release · 10 reviewed windows</small><strong>Haxby face stimulus dataset</strong></div><a href={releasePage}>Inspect the US$5 test release</a></footer>}
      </div>
    </div>
  </main>;
}
