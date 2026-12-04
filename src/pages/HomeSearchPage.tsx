import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search, ArrowRight, Users, FileText, Compass, RadioTower } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { fetchFeedItems } from "@/lib/feed-items";
import { fetchHappeningItems, happeningKindLabel } from "@/lib/happening-items";
import { parsePostCaption } from "@/lib/post-editor";
import { listBlockedPeerIds } from "@/lib/blocks";
import { listCircleDirectory } from "@/lib/circles";
import { useMyMarketplaceLocation } from "@/hooks/use-marketplace-location";

type Kind = "People" | "Posts" | "Circles" | "Activity" | "Explore";
type Result = { id: string; kind: Kind; title: string; detail?: string; image?: string | null; route: string; keywords?: string; owner?: string };
const tabs = ["All", "People", "Posts", "Circles", "Activity", "Explore"] as const;
const departments: Result[] = [
  ["Explore","/explore","Discover departments"], ["My Circle","/circle","Friends groups community updates"], ["Marketplace","/marketplace","Buy sell shopping"], ["Local Help","/local-help/services","Services tax accounting contractors"], ["Gigs","/gigs","Find help work"], ["Opportunities","/jobs","Jobs careers employment"], ["Events","/events","Local events"], ["Deals","/deals","Offers savings"], ["Radio","/radio","Music songs artists"], ["Radio Stations","/radio/stations","Podcasts broadcasts"], ["Books","/books","Reading library"], ["Wellness","/wellness","Fitness sleep"], ["Games","/games","Play"], ["YAJ AI","/ask-yaj","Assistant"], ["Settings","/settings","Language account preferences"], ["Help Center","/help","Support information"],
].map(([title,route,detail])=>({id:route,kind:"Explore",title,route,detail}));
const matches = (r:Result, q:string) => [r.title,r.detail,r.keywords].filter(Boolean).join(" ").toLowerCase().includes(q);
const rank = (r:Result,q:string) => r.title.toLowerCase().startsWith(q) ? 0 : 1;

export default function HomeSearchPage() {
  const navigate = useNavigate();
  const [params,setParams] = useSearchParams();
  const query = params.get("q") || "";
  const [debounced,setDebounced] = useState(query.trim());
  const [tab,setTab] = useState<typeof tabs[number]>("All");
  const {user,loading:authLoading} = useAuth();
  const {location:localArea,loading:areaLoading} = useMyMarketplaceLocation(user?.id);
  useEffect(()=>{const timer=window.setTimeout(()=>setDebounced(query.trim().slice(0,100)),250);return ()=>window.clearTimeout(timer);},[query]);
  const {data:blocked,isLoading:blocksLoading,isError:blocksError} = useQuery({
    queryKey:["home-search-blocks",user?.id], queryFn:()=>listBlockedPeerIds(user!.id),enabled:!!user,
  });
  const ready = !authLoading && (!user || (!!blocked && !blocksLoading && !blocksError));
  const people = useQuery({queryKey:["home-search-people",user?.id,debounced],enabled:ready,
    queryFn:async()=>{
      let request=supabase.from("profiles").select("user_id,display_name,avatar_url").order("created_at",{ascending:false}).limit(40);
      if(debounced) request=request.ilike("display_name","%"+debounced.replace(/[\\%_]/g,c=>"\\"+c)+"%");
      const {data,error}=await request;if(error)throw error;
      return (data||[]).map((p):Result=>({id:p.user_id,kind:"People",title:p.display_name||"YAJ member",image:p.avatar_url,route:p.user_id===user?.id?"/profile":"/artist/"+p.user_id,owner:p.user_id}));
    }});
  const feed=useQuery({queryKey:["feed-posts",user?.id||"public"],enabled:ready,queryFn:()=>fetchFeedItems({currentUserId:user?.id})});
  const circles=useQuery({queryKey:["home-search-circles",user?.id],enabled:ready,queryFn:async()=>{
    const directory=await listCircleDirectory();
    return directory.filter(c=>c.is_discoverable&&!c.is_private&&!c.is_personal).map((c):Result=>({id:c.id,kind:"Circles",title:c.name,detail:c.description||"Public Circle",image:c.cover_url,route:"/circle/c/"+c.id,owner:c.owner_id}));
  }});
  const updates=useQuery({queryKey:["home-search-circle-updates",user?.id],enabled:ready&&!!user,queryFn:async()=>{
    const {data,error}=await supabase.from("circle_members").select("circle_id").eq("user_id",user!.id).eq("status","approved");
    if(error)throw error;
    const ids=(data||[]).map(m=>m.circle_id);
    const {data:owned,error:ownerError}=await supabase.from("circles").select("id").eq("owner_id",user!.id);
    if(ownerError)throw ownerError;
    const allowed=Array.from(new Set([...ids,...(owned||[]).map(c=>c.id)]));
    if(!allowed.length)return [];
    const {data:rows,error:rowError}=await supabase.from("circle_contents").select("id,circle_id,author_id,title,body,activity_type,visibility").in("circle_id",allowed).in("visibility",["circle_members","public_in_circle"]).neq("activity_type","exclusive").order("created_at",{ascending:false}).limit(60);
    if(rowError)throw rowError;
    return (rows||[]).map((c):Result=>({id:c.id,kind:"Circles",title:c.title||c.body||"Circle update",detail:"My Circle · "+c.activity_type,keywords:c.body||"",route:"/circle/c/"+c.circle_id,owner:c.author_id}));
  }});
  const activity=useQuery({queryKey:["home-search-activity",user?.id,localArea.address,localArea.sharing],enabled:ready&&!areaLoading,queryFn:()=>fetchHappeningItems({currentUserId:user?.id,localArea})});
  const q=query.trim().toLowerCase();
  const results=useMemo(()=>{
    const posts:Result[]=(feed.data||[]).flatMap(item=>{
      if(item.itemType!=="post")return [];
      const {caption,meta}=parsePostCaption(item.caption);
      return [{id:item.id,kind:"Posts",title:meta?.title||caption||"Feed post",detail:item.profile.display_name,keywords:caption||"",image:meta?.coverUrl||(item.media_type==="image"?item.media_url:null),route:"/feed?post="+encodeURIComponent(item.id),owner:item.user_id}];
    });
    // Activity uses the same discovery source and area preference as the Home feed.
    // Posts are deliberately excluded here because they already have a separate tab.
    const recent:Result[]=(activity.data||[]).filter(a=>a.kind!=="post"&&a.route).map(a=>({id:a.id,kind:"Activity",title:a.title,detail:a.subtitle||happeningKindLabel(a.kind),image:a.coverUrl,route:a.route!}));
    return [...(people.data||[]),...posts,...(updates.data||[]),...(circles.data||[]),...recent,...departments]
      .filter(x=>!x.owner||!blocked?.has(x.owner)).filter(x=>!q||matches(x,q)).sort((a,b)=>q?rank(a,q)-rank(b,q):0);
  },[people.data,feed.data,updates.data,circles.data,activity.data,blocked,q]);
  const busy=authLoading||blocksLoading||people.isFetching||feed.isLoading||circles.isLoading||updates.isLoading||activity.isLoading;
  const partialError=blocksError||people.isError||feed.isError||circles.isError||updates.isError||activity.isError;
  const visible=ready?results.filter(r=>tab==="All"||r.kind===tab):departments.filter(r=>(tab==="All"||tab==="Explore")&&(!q||matches(r,q)));
  const groups=tab==="All"?tabs.slice(1):[tab];
  const iconFor=(kind:Kind)=>kind==="People"||kind==="Circles"?Users:kind==="Posts"?FileText:kind==="Activity"?RadioTower:Compass;
  return <div className="min-h-[65dvh] bg-background pb-28 text-foreground">
    <header className="sticky top-0 z-20 border-b border-border bg-background/95 px-4 pb-3 pt-4 backdrop-blur">
      <h1 className="mb-3 text-xl font-bold">Search YAJ</h1>
      <div className="relative"><Search className="absolute left-3 top-3 h-5 w-5 text-muted-foreground"/><input aria-label="Search YAJ" value={query} onChange={e=>{const v=e.target.value.slice(0,100);setParams(v?{q:v}:{},{replace:true});}} placeholder="Search people, posts, circles and more" className="h-11 w-full rounded-full border border-border bg-muted pl-10 pr-4 text-sm outline-none focus:ring-2 focus:ring-primary/30"/></div>
      <div className="mt-3 flex gap-2 overflow-x-auto scrollbar-hide">{tabs.map(t=><button type="button" key={t} aria-pressed={tab===t} onClick={()=>setTab(t)} className={`shrink-0 rounded-full px-3 py-2 text-xs font-semibold ${tab===t?"bg-primary text-primary-foreground":"bg-muted text-foreground"}`}>{t}</button>)}</div>
    </header>
    <main className="space-y-6 px-4 pt-5">
      {!q&&<p className="text-sm text-muted-foreground">Discover people, recent posts and activity across YAJ.</p>}
      {partialError&&<p role="status" className="text-xs text-muted-foreground">Some search sources are unavailable. Other results are still shown.</p>}
      {groups.map(kind=>{const rows=visible.filter(r=>r.kind===kind);if(!rows.length)return null;const shown=tab==="All"?rows.slice(0,5):rows;return <section key={kind}>
        <div className="mb-2 flex items-center justify-between"><h2 className="text-base font-bold">{kind}</h2>{tab==="All"&&rows.length>5&&<button type="button" onClick={()=>setTab(kind)} className="text-xs font-semibold text-primary">See all</button>}</div>
        <div className="divide-y divide-border rounded-2xl border border-border bg-card">{shown.map(row=>{const Icon=iconFor(row.kind);return <button type="button" key={row.kind+":"+row.id} onClick={()=>navigate(row.route)} className="flex w-full items-center gap-3 px-3 py-3 text-left">
          {row.image?<img src={row.image} alt="" loading="lazy" className={`h-12 w-12 shrink-0 object-cover ${row.kind==="People"?"rounded-full":"rounded-xl"}`}/>:<span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5"/></span>}
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{row.title}</span>{row.detail&&<span className="block truncate text-xs text-muted-foreground">{row.detail}</span>}</span><ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground"/>
        </button>})}</div></section>})}
      {busy&&<p role="status" className="py-3 text-center text-xs text-muted-foreground">Searching YAJ…</p>}
      {!busy&&!visible.length&&<p className="py-10 text-center text-sm text-muted-foreground">No matching results. Try a different name or keyword.</p>}
    </main>
  </div>;
}
