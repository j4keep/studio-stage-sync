import {useState} from "react";
import {Bookmark,Forward,Repeat2,FolderOpen} from "lucide-react";
import {useNavigate} from "react-router-dom";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {useAuth} from "@/contexts/AuthContext";
import {supabase} from "@/integrations/supabase/client";
import {toast} from "sonner";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from "@/components/ui/dropdown-menu";
const db=supabase as any;
export default function PostShareMenu({post,mobile=false}:{post:any;mobile?:boolean}){
 const {user}=useAuth();const navigate=useNavigate();const qc=useQueryClient();const [busy,setBusy]=useState(false);
 const id=post.repost_of||post.id;
 const query=useQuery({queryKey:["feed-bookmark",user?.id,id],enabled:!!user?.id&&!!id,queryFn:async()=>{const {data,error}=await db.from("feed_bookmarks").select("post_id").eq("user_id",user!.id).eq("post_id",id).maybeSingle();if(error)throw error;return !!data;}});
 const save=async()=>{
  if(!user){toast.error("Sign in to save posts");return;}if(busy||query.isPending||query.isError)return;setBusy(true);
  try{const {error}=query.data?await db.from("feed_bookmarks").delete().eq("user_id",user.id).eq("post_id",id):await db.from("feed_bookmarks").insert({user_id:user.id,post_id:id});if(error)throw error;toast.success(query.data?"Removed from bookmarks":"Post bookmarked");await qc.invalidateQueries({queryKey:["feed-bookmark",user.id]});await qc.invalidateQueries({queryKey:["feed-saved",user.id]});}catch{toast.error("Could not update bookmark");}finally{setBusy(false);}
 };
 const repost=async()=>{
  if(!user){toast.error("Sign in to repost");return;}if(busy)return;setBusy(true);
  try{const {data,error}=await db.rpc("yaj_repost",{p_post:id});if(error||!data)throw error||new Error("Repost unavailable");toast.success("Reposted to your feed");await qc.invalidateQueries();window.dispatchEvent(new Event("post-created"));}catch{toast.error("Could not repost this post");}finally{setBusy(false);}
 };
 const share=async()=>{const url=new URL(window.location.href);url.search="";url.hash="/feed?post="+encodeURIComponent(id);try{if(navigator.share){await navigator.share({title:"YAJ post",url:url.href});}else{await navigator.clipboard.writeText(url.href);toast.success("Link copied");}}catch(e){if((e as Error)?.name!=="AbortError")toast.error("Could not share this post");}};
 return <div onClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()} data-no-swipe>
 <DropdownMenu><DropdownMenuTrigger asChild><button type="button" aria-label="Share options" className={mobile?"feed-action-btn":"flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white"}><Forward className={mobile?"feed-action-icon":"h-5 w-5"}/></button></DropdownMenuTrigger>
 <DropdownMenuContent side="left" align="end" className="z-[200] min-w-44">
 <DropdownMenuItem onSelect={()=>void share()}><Forward className="mr-2 h-4 w-4"/>Share</DropdownMenuItem>
 <DropdownMenuItem disabled={busy|| (!!user&&(query.isPending||query.isError))} onSelect={()=>void save()}><Bookmark className={`mr-2 h-4 w-4 ${query.data?"fill-current":""}`}/>{query.data?"Remove bookmark":"Bookmark"}</DropdownMenuItem>
 <DropdownMenuItem disabled={busy||user?.id===(post.original_user_id||post.user_id)} onSelect={()=>void repost()}><Repeat2 className="mr-2 h-4 w-4"/>Repost</DropdownMenuItem>
 <DropdownMenuItem onSelect={()=>navigate("/feed?saved=1")}><FolderOpen className="mr-2 h-4 w-4"/>Saved posts</DropdownMenuItem>
 </DropdownMenuContent></DropdownMenu></div>;
}
