import {useEffect,useState,type RefObject} from "react";
import {supabase} from "@/integrations/supabase/client";
import {useI18n} from "@/i18n/I18nProvider";
import {useAuth} from "@/contexts/AuthContext";
import {cueAt,validateCues,type CaptionCue} from "../../../supabase/functions/_shared/video-caption-cues";

const CAPTION_MESSAGES:Record<string,string>={
 too_large:"This video is too large for captions.",
 too_long:"This video is too long for captions.",
 unsupported_format:"Captions aren't available for this type of video yet.",
 unsupported_source:"Captions aren't available for this video.",
 caption_limit:"You've prepared a lot of captions. Try again in an hour.",
 not_found:"This video is no longer available.",
};

export function useVideoCaptions(postId:string|undefined,mediaUrl:string|undefined,video:RefObject<HTMLVideoElement>,active:boolean){
 const {language}=useI18n();const {user}=useAuth();
 const identity=[user?.id,postId,mediaUrl,language].join("|");
 const [selected,setSelected]=useState("");
 const enabled=selected===identity&&!!user&&!!postId;
 const [state,setState]=useState<{key:string;status:string;cues:CaptionCue[]}>({key:"",status:"",cues:[]});
 const [line,setLine]=useState("");
 useEffect(()=>{
  if(!enabled||!active)return;
  let cancelled=false;let timer:ReturnType<typeof setTimeout>|undefined;let tries=0;
  setState({key:identity,status:"Preparing captions…",cues:[]});
  async function load(){
   try{
    const {data,error}=await supabase.functions.invoke("yaj-video-captions",{body:{post_id:postId,language}});
    if(cancelled)return;
    if(error){
     // The backend explains refusals it will not change its mind about (too large, wrong type, hourly limit).
     const info=await (error as {context?:Response}).context?.json?.().catch(()=>null);
     if(cancelled)return;
     const known=CAPTION_MESSAGES[info?.code as string];
     if(known){setState({key:identity,status:known,cues:[]});return;}
     throw error;
    }
    if(data?.state==="working"&&tries++<24){timer=setTimeout(load,5000);return;}
    if(data?.state!=="ready")throw new Error("Unavailable");
    const cues=validateCues(data.cues);
    setState({key:identity,status:cues.length?"":"No speech detected",cues});
   }catch{if(!cancelled)setState({key:identity,status:"Captions unavailable. Tap CC to retry.",cues:[]});}
  }void load();
  return()=>{cancelled=true;if(timer)clearTimeout(timer);};
 },[enabled,active,identity,postId,language]);
 useEffect(()=>{
  setLine("");
  if(!enabled||!active||state.key!==identity||!state.cues.length)return;
  const v=video.current;if(!v)return;
  const sync=()=>setLine(cueAt(state.cues,v.currentTime));
  sync();v.addEventListener("timeupdate",sync);v.addEventListener("seeked",sync);
  return()=>{v.removeEventListener("timeupdate",sync);v.removeEventListener("seeked",sync);};
 },[enabled,active,state,identity,video]);
 return {enabled,language,toggle:()=>setSelected(enabled?"":identity),line:enabled&&active&&state.key===identity?line:"",status:enabled&&active?(state.key===identity?state.status:"Preparing captions…"):""};
}
