import sources from "../../../lib/sources.json";
import atlas from "../../../lib/atlas.json";

type SourceResult = {url:string; title?:string; snippets?:string[]; content?:string; error?:unknown; truncated?:boolean; stale?:boolean};
type RequestArgs = {action:string; query:string; stream?:boolean};
async function keenable(method: string, payload: object) {
  const res = await fetch("https://api.keenable.ai/v1/" + method + "/public", {
    method: "POST",
    headers: {"Content-Type":"application/json","X-Keenable-Title":"Arctic Dataset Lab"},
    body: JSON.stringify(payload), signal: AbortSignal.timeout(22000)
  });
  if (!res.ok) throw new Error("Keenable returned HTTP " + res.status + ". Try again later.");
  return await res.json() as {results?:SourceResult[]};
}

type Stage = (label:string) => void;

async function execute(action:string, query:string, stage:Stage) {
    if(action === "images") {
      stage("Requesting candidate photographs from Openverse");
      const url = new URL("https://api.openverse.org/v1/images/");
      url.search = new URLSearchParams({q:query,page_size:"8",mature:"false"}).toString();
      const response = await fetch(url, {headers:{"User-Agent":"ArcticDatasetLab/1.1 (image research workspace)"},signal:AbortSignal.timeout(20000)});
      if(!response.ok) throw Error("Openverse returned HTTP "+response.status+". Revise the query or retry.");
      const catalog = await response.json() as {results?:Record<string,string>[]};
      stage("Reading image titles, attribution and licence fields");
      const hits = (catalog.results || []).filter((r:{foreign_landing_url?:string})=>r.foreign_landing_url?.startsWith("https://")).map((r:Record<string,string>)=>({
        title:r.title||"Untitled photograph",url:r.foreign_landing_url,thumbnail:r.thumbnail?.startsWith("https://")?r.thumbnail:"",creator:r.creator,license:r.license,license_url:r.license_url,source:r.source,
      }));
      return {hits,receipt:"1 Openverse catalogue call · 0 model tokens · no payment credentials used"};
    }
    if (action === "discover" || action === "companies") {
      stage("Searching publisher pages with Keenable");
      const data = await keenable("search",{query:query.trim(),max_results:action==="companies"?12:5,disable_cards:true,...(action==="companies"?{site:"ycombinator.com",exclude_domains:["news.ycombinator.com"]}:{})});
      stage("Preparing source records for review");
      const hits = (data.results || []).filter((hit:{url?:string}) => hit.url?.startsWith("https://") && (action!=="companies" || /^https:\/\/(?:www\.)?ycombinator\.com\/companies\/[a-z0-9-]+\/?$/.test(hit.url))).map((hit:{url:string,title?:string,snippets?:string[]})=>({url:hit.url,title:hit.title || new URL(hit.url).hostname,evidence:hit.snippets?.[0]?.slice(0,320)}));
      return {hits, receipt:"1 keyless Keenable search · 0 model tokens · US$0 provider charge"};
    }
    if (action !== "refresh") throw Error("Unknown operation.");
    const [, eventsUrl,timingUrl] = sources.fmri;
    stage("Fetching the two OpenNeuro publisher files");
    const data = await keenable("fetch",{urls:[eventsUrl,timingUrl],retrieval:{max_age_hours:0},content:{max_chars:18000}});
    const content = (url:string) => {
      const row = data.results?.find((r:{url:string})=>r.url===url);
      if (!row?.content || row.error || row.truncated || row.stale) throw new Error("The publisher file is unavailable or incomplete.");
      return String(row.content);
    };
    stage("Checking scan timing and joining event windows");
    const tr = Number(JSON.parse(content(timingUrl)).RepetitionTime);
    if (tr !== 2.5) throw new Error("Source timing differs from the verified scan header.");
    const lines = content(eventsUrl).trim().split(/\r?\n/);
    const fields = lines.shift()!.split("\t");
    const rows = atlas.fmri.map(r=>({...r,events:[] as typeof r.events}));
    for (const line of lines) {
      const cells=line.split("\t");
      const onset=Number(cells[fields.indexOf("onset")]), duration=Number(cells[fields.indexOf("duration")]), stimulus=cells[fields.indexOf("trial_type")];
      if (!stimulus || !Number.isFinite(onset+duration) || onset<0 || duration<=0 || onset+duration>rows.length*tr) throw new Error("The source event timing could not be verified.");
      for(let i=Math.floor(onset/tr); i<Math.ceil((onset+duration)/tr); i++){
        const overlap=Math.min((i+1)*tr,onset+duration)-Math.max(i*tr,onset);
        if(overlap>0) rows[i].events.push({stimulus,onset_seconds:onset,duration_seconds:duration,overlap_seconds:overlap});
      }
    }
    if (!lines.length) throw new Error("No stimulus records were returned.");
    for(const row of rows) row.value=[...new Set(row.events.map(e=>e.stimulus))].join(", ") || "No annotated stimulus";
    return {rows,receipt:"1 keyless Keenable fetch · 2 publisher files · 0 model tokens · US$0 provider charge",at:new Date().toISOString()};

}

export async function POST(request:Request) {
  const args=await request.json().catch(()=>null) as RequestArgs|null;
  if(!args || !["refresh","discover","images","companies"].includes(args.action) || (args.action!=="refresh" && (typeof args.query!=="string" || !args.query.trim() || args.query.length>700))) return Response.json({error:"Enter a query of 1–700 characters."},{status:400});
  if(!args.stream) {
    try{return Response.json(await execute(args.action,args.query,()=>{}))}
    catch(e){return Response.json({error:e instanceof Error?e.message:"Request failed."},{status:502})}
  }
  const encoder=new TextEncoder();
  let open=true;
  const body=new ReadableStream({
    async start(controller){
      const send=(data:object)=>{if(open)controller.enqueue(encoder.encode(JSON.stringify(data)+"\n"))};
      try{const data=await execute(args.action,args.query,(label)=>send({event:"stage",label}));send({event:"result",data})}
      catch(e){send({event:"error",message:e instanceof Error?e.message:"Source request failed."})}
      finally{if(open)controller.close()}
    },cancel(){open=false}
  });
  return new Response(body,{headers:{"Content-Type":"application/x-ndjson","Cache-Control":"no-store"}});
}
