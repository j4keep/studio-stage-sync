import { createClient } from "npm:@supabase/supabase-js@2";
import { RoomServiceClient } from "npm:livekit-server-sdk@2.9.0";
import { isServiceCaller } from "../_shared/service-caller.ts";
// Invoke every minute from a trusted backend scheduler. Never expose the scheduler credential to clients.
Deno.serve(async req=>{
 const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(req.method!=="POST" || !key || !(await isServiceCaller(req))) return new Response("Unauthorized",{status:401});
 const db=createClient(Deno.env.get("SUPABASE_URL")!,key,{auth:{persistSession:false}});
 const url=Deno.env.get("LIVEKIT_URL"),api=Deno.env.get("LIVEKIT_API_KEY"),secret=Deno.env.get("LIVEKIT_API_SECRET");
 if(!url||!api||!secret)return new Response("Unavailable",{status:503});
 const lk=new RoomServiceClient(url.replace(/^ws/,"http"),api,secret);
 const {data,error}=await db.from("broadcast_host_sessions").select("id,host_id,room").is("ended_at",null).lte("expires_at",new Date().toISOString()).limit(100);
 if(error)return new Response("Unavailable",{status:503});
 let closed=0,failed=0;
 for(const s of data??[]){
  try{
   const end=await db.rpc("live_stage_end",{p_host:s.host_id,p_room:s.room});
   if(end.error)throw end.error;
   try{await lk.deleteRoom(s.room);}catch(e){if(!/not.?found|does not exist|404/i.test(String((e as Error)?.message??e)))throw e;}
   const finish=await db.rpc("broadcast_host_finish",{p_host:s.host_id,p_room:s.room,p_session:s.id});
   if(finish.error)throw finish.error;
   if(finish.data)closed++;
  }catch{failed++;}
 }
 return Response.json({closed,failed},{status:failed?503:200});
});
