import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";
import { createClient } from "npm:@supabase/supabase-js@2";
import { classifyR2Key, validateR2Key } from "../_shared/r2-access.ts";
import { isServiceCaller } from "../_shared/service-caller.ts";

// Read-only inventory, paginated. No bucket objects or ledger entries are modified.
// The service-only caller must collect all pages while uploads are paused before reconciling.
Deno.serve(async req => {
  const secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(req.method!=="POST" || !secret || !(await isServiceCaller(req))) return new Response("Unauthorized",{status:401});
  try {
    const accessKeyId=Deno.env.get("R2_ACCESS_KEY_ID")?.trim();
    const secretAccessKey=Deno.env.get("R2_SECRET_ACCESS_KEY")?.trim();
    const accountId=Deno.env.get("R2_ACCOUNT_ID")?.trim();
    if(!accessKeyId||!secretAccessKey||!accountId) throw new Error("configuration");
    const body=await req.json();
    const continuation=body?.continuation;
    if(continuation!=null && (typeof continuation!=="string" || continuation.length>4096)) return new Response("Invalid cursor",{status:400});
    const db=createClient(Deno.env.get("SUPABASE_URL")!,secret,{auth:{persistSession:false}});
    const client=new AwsClient({accessKeyId,secretAccessKey,service:"s3",region:"auto"});
    const url=new URL(`https://${accountId}.r2.cloudflarestorage.com/wheuat-media`);
    url.searchParams.set("list-type","2");
    url.searchParams.set("max-keys","100");
    url.searchParams.set("encoding-type","url");
    if(continuation)url.searchParams.set("continuation-token",continuation);
    const resp=await client.fetch(url.toString());
    if(!resp.ok)throw new Error("listing");
    const xml=await resp.text();
    // R2 URL-encodes keys, avoiding XML metacharacters inside Key. Decode XML entities
    // for continuation tokens and then URL-decode keys exactly once.
    const unescape=(s:string)=>s.replace(/&(?:amp|lt|gt|quot|apos);/g,x=>({"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'"}[x]??x));
    const field=(block:string,name:string)=>{const m=block.match(new RegExp("<"+name+">([\\s\\S]*?)</"+name+">"));return m?unescape(m[1]):null;};
    if(!/<ListBucketResult(?:\s|>)/.test(xml))throw new Error("unexpected listing");
    const items=[];
    for(const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)){
      const encoded=field(match[1],"Key"),rawSize=field(match[1],"Size");
      if(encoded===null||rawSize===null||!/^\d+$/.test(rawSize))throw new Error("invalid object");
      const key=decodeURIComponent(encoded),bytes=Number(rawSize);
      if(!Number.isSafeInteger(bytes)||bytes<0)throw new Error("invalid size");
      const valid=validateR2Key(key);
      const cls=valid.ok?classifyR2Key(key):{kind:"unknown"} as const;
      let owner:string|null=null;
      if(cls.kind==="owner") owner=cls.ownerId;
      else if(cls.kind==="podcast-episode"){
        const {data,error}=await db.from("podcast_episodes").select("host_user_id").eq("id",cls.episodeId).maybeSingle();
        if(error)throw error;
        owner=data?.host_user_id??null;
      }
      const {data:ledger,error}=await db.from("storage_usage_objects").select("user_id,status,actual_bytes,reserved_bytes").eq("object_key",key).maybeSingle();
      if(error)throw error;
      items.push({key,bytes,owner_id:owner,classification:cls.kind,ledger_owner:ledger?.user_id??null,ledger_status:ledger?.status??null,ledger_bytes:ledger?.actual_bytes??ledger?.reserved_bytes??null,
        conflict:!!(owner&&ledger&&ledger.user_id!==owner)});
    }
    const truncated=field(xml,"IsTruncated");
    const next=field(xml,"NextContinuationToken");
    if(!["true","false"].includes(truncated??"") || (truncated==="true"&&!next))throw new Error("incomplete page");
    return Response.json({items,next:truncated==="true"?next:null,read_only:true});
  } catch {return Response.json({error:"Inventory unavailable"},{status:503});}
});
