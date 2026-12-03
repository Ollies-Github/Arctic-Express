export type Kind="images"|"catalogues"|"references"|"companies"|"refresh";
export type Plan={brief:string;terms:string;kind:Kind;change:string;stimulus?:string};
export type Asset={url:string;title:string;thumbnail?:string;creator?:string;license?:string;license_url?:string;source?:string;evidence?:string};
export type JoinCounts={source:number;selected:number|null;label:string};
export type Run={comparison?:JoinCounts;plan:Plan;steps:string[];status:"running"|"complete"|"error"|"rejected"|"interrupted";started:number;elapsed:number;receipt:string;note:string};
export const methods:Record<Kind,{label:string;tool:string;detail:string}>={
  images:{label:"Image records",tool:"Openverse",detail:"Review photos, creators and licences."},
  catalogues:{label:"Dataset catalogues",tool:"Keenable",detail:"Find published collections and dataset cards."},
  references:{label:"Web references",tool:"Keenable",detail:"Collect background pages with source links."},
  companies:{label:"YC companies",tool:"Keenable",detail:"Find matching company profiles in the YC directory."},
  refresh:{label:"Refresh fMRI join",tool:"Keenable",detail:"Read the two publisher files and rebuild the volume–event join."}
};
const haxbyVocabulary = new Set((
 "please can could you give me find get show build i want need make create join combine label refresh rebuild " +
 "the a an with on of for to from and only just some all labelled labeled visual stimulus stimuli " +
 "presentation presentations brain functional haxby fmri mri scan scans data set sets dataset datasets " +
 "run 01 volume volumes window windows labels event events timing timings face faces cat cats house houses " +
 "bottle bottles chair chairs shoe shoes scissors"
).split(" "));
export function canUseHaxby(brief: string) {
  const tokens=brief.toLowerCase().trim().split(/[\s,.?!–-]+/).filter(Boolean);
  if (/^(?:rebuild|refresh) the join[.!?]?$/i.test(brief.trim())) return true;
  return tokens.some(t=>t==="fmri"||t==="mri"||t==="haxby") && tokens.every(t=>haxbyVocabulary.has(t));
}
export function proposal(brief:string):Plan{
 const refresh=canUseHaxby(brief);
 const label=brief.toLowerCase().match(/\b(faces?|cats?|houses?|bottles?|chairs?|shoes?|scissors)\b/g);
 const labels=Array.from(new Set(label?.map(item=>item==="scissors"?item:item.replace(/s$/,""))));
 const stimulus=labels.length===1 ? labels[0] : undefined;
 const terms=brief.replace(/^(?:(?:please|can you|could you)\s+)*(?:make|build|create|get|find|give me)\s+(?:(?:me|a|an|some|labelled|labeled|image|photo)\s+)*(?:data\s*set|data|photos?|images?)\s+(?:on|of|for|about)\s+/i,"").trim()||brief;
 const kind=refresh && labels.length<2?"refresh":/\b(?:yc|y combinator)\b/i.test(brief)?"companies":/\b(image|images|photographs?|photos?|cats?|birds?|dogs?)\b/i.test(brief)&&!/(?:mri|scan|stimulus)/i.test(brief)?"images":"catalogues";
 return {brief,terms,kind,change:"",stimulus};
}
export function lookup(plan:Plan){return [plan.terms,plan.change,plan.kind==="catalogues"?"dataset repository labelled data download":""].filter(Boolean).join(" ")}
