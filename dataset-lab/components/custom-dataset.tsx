"use client";
import {useState} from "react";

const queues = ["Document submission","Claim status","Human review"] as const;
type Queue = typeof queues[number];
type Row = {id:string;text:string;origin:"Synthetic example"|"User supplied";label:Queue;decision:"pending"|"accepted"|"excluded"};
const examples=[
  "Berikut saya lampirkan kuitansi dan formulir klaim yang sudah diisi.",
  "Sudah dua minggu sejak saya mengajukan klaim. Bagaimana statusnya?",
  "Saya sudah kirim dokumen kemarin. Apakah klaim saya sudah diproses?",
  "Saya ingin menyampaikan keluhan tentang penanganan klaim saya.",
  "Mohon konfirmasi apakah berkas yang saya unggah sudah diterima.",
  "Kapan saya bisa mendapatkan kabar tentang pengajuan saya?"
];
function suggestion(text:string):Queue{
  const documents=/lampir|dokumen|berkas|formulir|unggah|kuitansi/i.test(text);
  const status=/status|diproses|kabar|kapan/i.test(text);
  if(documents===status)return "Human review";
  return documents?"Document submission":"Claim status";
}
function rowFor(id:string,text:string,origin:Row["origin"]):Row{
  return {id,text,origin,label:suggestion(text),decision:"pending"};
}
const definitions=[
  "Document submission covers sending paperwork or confirming receipt.",
  "Claim status covers progress or timing of an existing claim.",
  "Human review covers mixed, ambiguous or out-of-scope messages."
];
export function CustomDataset({close}:{close:()=>void}){
  const [brief,setBrief]=useState("Route inbound Indonesian insurance messages to the right claims-support queue.");
  const [rows,setRows]=useState<Row[]>(()=>examples.map((s,i)=>rowFor("sample-"+(i+1),s,"Synthetic example")));
  const [sample,setSample]=useState(""),[receipt,setReceipt]=useState("");
  const accepted=rows.filter(r=>r.decision==="accepted");
  function update(id:string,patch:Partial<Pick<Row,"decision"|"label">>){
    setRows(prev=>prev.map(row=>row.id===id?{...row,...patch}:row));setReceipt("");
  }
  async function release(){
    const body={brief:brief.trim(),language:"id",task:"support_message_routing",label_definitions:definitions,records:accepted.map(({id,text,origin,label})=>({id,text,origin,label})),counts:{accepted:accepted.length,excluded:rows.filter(r=>r.decision==="excluded").length,pending:rows.filter(r=>r.decision==="pending").length}};
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(body)));
    const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
    const url=URL.createObjectURL(new Blob([JSON.stringify({version:hash,...body},null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="claims-routing-"+hash.slice(0,10)+".json";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);setReceipt("Exported "+accepted.length+" reviewed records · version "+hash.slice(0,10));
  }
  return <section className="custom" aria-label="Custom dataset order">
    <div className="resultHead"><div><small>Custom dataset · Indonesian</small><h2>Claims inbox routing</h2></div><button onClick={close}>Back to workspace</button></div>
    <p>Review six synthetic messages against a buyer’s routing brief. Suggestions use keyword rules. You choose the final labels.</p>
    <label htmlFor="buyer-brief">Buyer’s task</label><textarea id="buyer-brief" value={brief} onChange={e=>{setBrief(e.target.value);setReceipt("")}} maxLength={700}/>
    <details><summary>Label definitions</summary><ul>{definitions.map(d=><li key={d}>{d}</li>)}</ul></details>
    <div className="reviewRows">{rows.map(row=><article key={row.id} data-decision={row.decision}>
      <div className="traceTitle"><small>{row.id} · {row.origin}</small><span>{row.decision}</span></div>
      <p lang="id">{row.text}</p>
      <div className="controls"><select aria-label={"Label for "+row.id} value={row.label} onChange={e=>update(row.id,{label:e.target.value as Queue,decision:"pending"})}>{queues.map(q=><option key={q}>{q}</option>)}</select>
      <button aria-pressed={row.decision==="accepted"} onClick={()=>update(row.id,{decision:row.decision==="accepted"?"pending":"accepted"})}>Accept</button>
      <button aria-pressed={row.decision==="excluded"} onClick={()=>update(row.id,{decision:row.decision==="excluded"?"pending":"excluded"})}>Exclude</button></div>
    </article>)}</div>
    <form onSubmit={e=>{e.preventDefault();if(!sample.trim())return;setRows(prev=>[...prev,rowFor("custom-"+crypto.randomUUID().slice(0,8),sample.trim(),"User supplied")]);setSample("");setReceipt("")}}>
      <label htmlFor="own-example">Add a de-identified example you have permission to use</label>
      <textarea id="own-example" value={sample} onChange={e=>setSample(e.target.value)} maxLength={1400} placeholder="Paste an Indonesian support message…"/>
      <button disabled={!sample.trim()}>Add to review</button>
    </form>
    <div className="resultHead"><div><small>Local review · 0 provider calls</small><b>{accepted.length} of {rows.length} accepted</b></div><button className="primary" disabled={!accepted.length||!brief.trim()} onClick={release}>Export reviewed dataset</button></div>
    <p className="hint" role="status">{receipt||"Draft stays in this tab until reload. Export to keep the reviewed version."}</p>
  </section>;
}
