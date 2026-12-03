import {archive,publisher,coverage,type Release} from "../../../lib/monitor";

type Entry = {id:string;parent:{id:string};versions:{index:number};created:string;files:{entries:Record<string,{checksum:string}>}};
export async function GET(request:Request) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload:object) => {if(!request.signal.aborted)controller.enqueue(encoder.encode(JSON.stringify(payload)+"\n"))};
      const phase = (role:string,detail:string) => send({type:"phase",role,detail,at:new Date().toISOString()});
      let called=false;
      try {
        phase("Source reader","Checking the FMI release page with Keenable");
        called=true;
        const response=await fetch("https://api.keenable.ai/v1/fetch/public", {method:"POST",headers:{"Content-Type":"application/json","X-Keenable-Title":"Arctic Dataset Lab"},body:JSON.stringify({urls:[publisher],content:{max_chars:1600},retrieval:{max_age_hours:0}}),signal:AbortSignal.timeout(18000)});
        if(!response.ok)throw Error("Keenable returned HTTP "+response.status);
        const evidence=await response.json() as {results?:{url:string;content?:string;error?:unknown;stale?:boolean}[]};
        const page=evidence.results?.find(r=>r.url===publisher);
        if(!page?.content || page.error || page.stale || !page.content.includes("Rovaniemi"))throw Error("Keenable could not confirm the FMI source.");
        send({type:"evidence",url:publisher});
        phase("Version checker","Reading timestamped file lists and checksums from the publisher");
        const list=await fetch(archive,{cache:"no-store",signal:AbortSignal.timeout(18000)});
        if(!list.ok)throw Error("FMI returned HTTP "+list.status);
        const result=await list.json() as {hits:{hits:Entry[];total:number|{value:number}}};
        const count=typeof result.hits.total==="number"?result.hits.total:result.hits.total.value;
        const releases:Release[]=result.hits.hits.map(r=>{
          if(r.parent.id!=="bfxck-51024" || !/^[a-z0-9]+-[a-z0-9]+$/.test(r.id) || !Number.isInteger(r.versions.index) || !Number.isFinite(Date.parse(r.created)))throw Error("FMI returned an unrecognized release.");
          const files:Record<string,string>={};
          for(const [name,file] of Object.entries(r.files.entries)){
            if(!/^md5:[0-9a-f]{32}$/i.test(file.checksum))throw Error("A file checksum needs review.");
            files[name]=file.checksum;
          }
          return {id:r.id,version:r.versions.index,at:r.created,files};
        }).sort((a,b)=>a.version-b.version);
        if(!releases.length || releases.length!==count || new Set(releases.map(r=>r.version)).size!==count)throw Error("The publisher history is incomplete.");
        phase("Join reviewer","Matching the weather and station files to the verified train cohort");
        send({type:"history",releases});
        const latestCoverage=coverage(releases[releases.length-1]);
        send({type:"result",latestCoverage,releases,at:new Date().toISOString(),receipt:"1 keyless Keenable fetch · 1 FMI catalogue request · 0 model tokens · US$0 provider charge"});
      }catch(e){send({type:"error",message:e instanceof Error?e.message:"Source check failed",receipt:called?"Keenable fetch attempted · 0 model tokens":"0 model tokens"})}
      finally{if(!request.signal.aborted)controller.close()}
    }
  });
  return new Response(stream,{headers:{"Content-Type":"application/x-ndjson","Cache-Control":"no-store"}});
}
