import {describe,it,expect} from "vitest";
import {cueAt,validateCues} from "../../../supabase/functions/_shared/video-caption-cues";
describe("video caption timing",()=>{
 const cues=validateCues([{start:1,end:3,text:"Hola"},{start:4,end:6,text:"Gracias"}]);
 it("tracks playback, gaps and backward seeks",()=>{expect([cueAt(cues,0),cueAt(cues,1),cueAt(cues,3),cueAt(cues,5),cueAt(cues,1)]).toEqual(["","Hola","","Gracias","Hola"]);});
 it("rejects fabricated invalid timing",()=>{expect(()=>validateCues([{start:2,end:1,text:"bad"}])).toThrow();expect(()=>validateCues([{start:NaN,end:2,text:"bad"}])).toThrow();});
 it("accepts no speech",()=>expect(validateCues([])).toEqual([]));
});