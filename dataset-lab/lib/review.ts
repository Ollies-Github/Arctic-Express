export type Kind="images"|"catalogues"|"references"|"companies"|"refresh";
export type Plan={brief:string;terms:string;kind:Kind;change:string};
export type Asset={url:string;title:string;thumbnail?:string;creator?:string;license?:string;license_url?:string;source?:string;evidence?:string};
export type Run={plan:Plan;steps:string[];status:"running"|"complete"|"error"|"rejected"|"interrupted";started:number;elapsed:number;receipt:string;note:string};
export const methods:Record<Kind,{label:string;tool:string;detail:string}>={
  images:{label:"Image records",tool:"Openverse",detail:"Review photos, creators and licences."},
  catalogues:{label:"Dataset catalogues",tool:"Keenable",detail:"Find published collections and dataset cards."},
  references:{label:"Web references",tool:"Keenable",detail:"Collect background pages with source links."},
  companies:{label:"YC companies",tool:"Keenable",detail:"Find matching company profiles in the YC directory."},
  refresh:{label:"Refresh fMRI join",tool:"Keenable",detail:"Read the two publisher files and rebuild the volume–event join."}
};
export function proposal(brief:string):Plan{
 const refresh=/^refresh.*(?:mri|join)|^rebuild the join/i.test(brief);
 const terms=brief.replace(/^(?:(?:please|can you|could you)\s+)*(?:make|build|create|get|find|give me)\s+(?:(?:me|a|an|some|labelled|labeled|image|photo)\s+)*(?:data\s*set|data|photos?|images?)\s+(?:on|of|for|about)\s+/i,"").trim()||brief;
 const kind=refresh?"refresh":/\b(?:yc|y combinator)\b/i.test(brief)?"companies":/\b(image|images|photographs?|photos?|cats?|birds?|dogs?)\b/i.test(brief)&&!/(?:mri|scan|stimulus)/i.test(brief)?"images":"catalogues";
 return {brief,terms,kind,change:""};
}
export function lookup(plan:Plan){return [plan.terms,plan.change,plan.kind==="catalogues"?"dataset repository labelled data download":""].filter(Boolean).join(" ")}
