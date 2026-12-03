"use client";
import {useState} from "react";

export type Observation = {id:string; name:string; value:number; label:string; href:string};
export function CollectionInspector({observations,rail}:{observations:Observation[];rail:boolean}) {
  const [picked,setPicked]=useState("");
  const active=observations.find(r=>r.id===picked) ?? observations[0];
  const numbers=observations.map(r=>r.value);
  const max=Math.max(1,...numbers), min=Math.min(0,...numbers), span=max-min;
  const baseline=(max/span)*100;
  return <section className="viewer profileViewer" aria-label="Collection preview">
    <div className="viewerHeading"><span className="eyebrow">{rail?"Digitraffic · Train 265":"CDC PLACES · Alabama"}</span><h2>{rail?"Arrival delays":"Adult asthma prevalence"}</h2></div>
    {active ? <>
      <p className="profileValue">{active.label}</p><p className="profileName">{active.name}</p>
      <div className="barPlot" role="group" aria-label={rail?"Select a departure":"Select a county"}>
        <span className="zeroLine" style={{top:baseline+"%"}}/>
        {observations.map(row=>{const height=Math.max(1.5,Math.abs(row.value)/span*100);
          return <button type="button" className="barHit" key={row.id} aria-label={row.name+", "+row.label} aria-pressed={row.id===active.id} onClick={()=>setPicked(row.id)}>
            <span style={{top:(row.value>=0?baseline-height:baseline)+"%",height:height+"%"}}/>
          </button>;})}
      </div>
      <label className="observationSelect">{rail?"Departure":"County"}
        <select value={active.id} onChange={e=>setPicked(e.target.value)}>{observations.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>
      </label>
      <a className="lightLink" href={active.href} target="_blank" rel="noreferrer">Open publisher record</a>
      {rail&&<a className="lightLink" href="/monitor">Compare weather releases</a>}
    </> : <p>No rows match this filter.</p>}
  </section>;
}
