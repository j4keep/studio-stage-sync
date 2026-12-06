export type CaptionCue={start:number;end:number;text:string};
export function validateCues(raw:unknown):CaptionCue[]{
 if(!Array.isArray(raw)||raw.length>2000)throw new Error("Invalid captions");
 let previous=-1;
 return raw.map((x)=>{
  if(!x||typeof x.start!=="number"||typeof x.end!=="number"||!Number.isFinite(x.start)||!Number.isFinite(x.end)||x.start<0||x.start<previous||x.end<=x.start||x.end>1800||typeof x.text!=="string"||!x.text.trim()||x.text.length>1000)throw new Error("Invalid caption timing");
  previous=x.start;
  return {start:x.start,end:x.end,text:x.text.trim()};
 });
}
export function cueAt(cues:CaptionCue[],time:number):string{
 return cues.filter(c=>c.start<=time&&time<c.end).map(c=>c.text).join(" ");
}
