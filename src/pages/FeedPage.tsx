import { useMemo, useEffect, useState, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { MessageCircle, Search, Users, Sparkles, Bookmark, X } from "lucide-react";
import { fetchFeedItems } from "@/lib/feed-items";
import { fetchHappeningItems, type HappeningItem } from "@/lib/happening-items";
import { forceIosAudioSessionToPlayback, initFeedAudioUnlockOnGesture, unlockFeedAudioSession } from "@/lib/feed-video-playback";
import { stopAllPageMedia } from "@/lib/stop-page-media";
import { listActivePublicLiveSessions, liveSessionRoute } from "@/lib/circle-live";
import FeedThumbCard from "@/components/feed/FeedThumbCard";
import LiveNowCard from "@/components/feed/LiveNowCard";
import HappeningThumbCard from "@/components/feed/HappeningThumbCard";
import HappeningFullscreenViewer from "@/components/feed/HappeningFullscreenViewer";
import FeedFullscreenViewer from "@/components/feed/FeedFullscreenViewer";
import DesktopPostDetail from "@/components/feed/DesktopPostDetail";
import LiveGamesRail from "@/components/games/live/LiveGamesRail";
import FlagBackground from "@/components/FlagBackground";
import NotificationBell from "@/components/NotificationBell";
import IncognitoHeaderButton from "@/components/IncognitoHeaderButton";
import { useIsDesktop } from "@/hooks/use-is-desktop";
import yajLogo from "@/assets/yaj-logo.png";
import { useMyMarketplaceLocation } from "@/hooks/use-marketplace-location";

interface TrendingCreator {
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
}

type ViewerState = { rail: "post"; index: number } | null;

const FeedPage = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const { location: localArea, loading: localAreaLoading } = useMyMarketplaceLocation(user?.id);
  const isDesktop = useIsDesktop();
  const [viewer, setViewer] = useState<ViewerState>(null);
  const openPostId = searchParams.get("post");
  const savedOnly=searchParams.get("saved")==="1";
  const [sideOpen,setSideOpen]=useState(false);
  const openedPostDeepLinkRef = useRef<string | null>(null);
  const mobileFeedScrollRef = useRef<HTMLDivElement>(null);
  const desktopFeedScrollRef = useRef<HTMLElement>(null);
  const happeningRailRef = useRef<HTMLDivElement>(null);
  const [activeHappeningId, setActiveHappeningId] = useState<string | null>(null);
  const [happeningViewerIndex, setHappeningViewerIndex] = useState<number | null>(null);

  const { data: items = [], isLoading, refetch: refetchFeed } = useQuery({
    queryKey: [savedOnly?"feed-saved":"feed-posts", user?.id || "public",openPostId],
    queryFn: () => fetchFeedItems({ currentUserId: user?.id,saved:savedOnly,postId:openPostId||undefined }),
    enabled: !authLoading,
    staleTime: 0,
  });

  useEffect(() => {
    const refresh = () => void refetchFeed();
    window.addEventListener("post-created", refresh);
    const ch = supabase
      .channel("yaj-feed-posts")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "posts" }, refresh)
      .subscribe();
    return () => {
      window.removeEventListener("post-created", refresh);
      void supabase.removeChannel(ch);
    };
  }, [refetchFeed]);

  const { data: happening = [], isLoading: happeningLoading } = useQuery({
    queryKey: [
      "happening-feed",
      user?.id || "public",
      localArea.address || "",
      localArea.sharing ? "nearby" : "anywhere",
    ],
    queryFn: () => fetchHappeningItems({ currentUserId: user?.id, localArea }),
    enabled: !authLoading && !localAreaLoading,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
  });

  const { data: trending = [] } = useQuery<TrendingCreator[]>({
    queryKey: ["trending-creators", user?.id || "public"],
    enabled: !authLoading,
    queryFn: async () => {
      const { data } = await (supabase as any)
        .from("profiles")
        .select("user_id, display_name, avatar_url")
        .order("created_at", { ascending: false })
        .limit(12);
      return (data as TrendingCreator[]) || [];
    },
  });

  const { data: liveNow = [], refetch: refetchLiveNow } = useQuery({
    queryKey: ["live-now", user?.id],
    refetchInterval: 4000,
    queryFn: () => listActivePublicLiveSessions(20, user?.id),
  });

  useEffect(() => {
    const channel = supabase
      .channel("feed-live-now")
      .on("postgres_changes", { event: "*", schema: "public", table: "circle_live_sessions" }, () => void refetchLiveNow())
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refetchLiveNow]);

  const posts = useMemo(() => {
    const nextPosts: any[] = [];
    items.forEach((it: any) => {
      if (it.itemType === "post") nextPosts.push(it);
    });
    return nextPosts;
  }, [items]);

  useEffect(() => {
    initFeedAudioUnlockOnGesture();
  }, []);

  useEffect(() => {
    const firstVideo = happening.find(
      (item) => item.mediaType === "video" && Boolean(item.previewVideoUrl),
    );
    setActiveHappeningId((current) => {
      if (current && happening.some((item) => item.id === current)) return current;
      return firstVideo?.id || null;
    });
  }, [happening]);

  const syncHappeningPreview = () => {
    const rail = happeningRailRef.current;
    if (!rail) return;
    const railRect = rail.getBoundingClientRect();
    const center = railRect.left + railRect.width / 2;
    let bestId: string | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    rail.querySelectorAll<HTMLElement>("[data-happening-video='true']").forEach((card) => {
      const rect = card.getBoundingClientRect();
      if (rect.right <= railRect.left || rect.left >= railRect.right) return;
      const cardCenter = rect.left + rect.width / 2;
      const distance = Math.abs(cardCenter - center);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestId = card.dataset.happeningId || null;
      }
    });

    if (bestId) setActiveHappeningId(bestId);
  };

  useEffect(() => {
    const scrollTop = () => {
      mobileFeedScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      desktopFeedScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    };
    window.addEventListener("feed-scroll-top", scrollTop);
    return () => window.removeEventListener("feed-scroll-top", scrollTop);
  }, []);

  const openPostItem = (index: number) => {
    stopAllPageMedia();
    forceIosAudioSessionToPlayback();
    unlockFeedAudioSession();
    setViewer({ rail: "post", index });
  };

  const closeViewer = () => {
    stopAllPageMedia({ detachStreams: true });
    openedPostDeepLinkRef.current = null;
    setViewer(null);
  };

  useEffect(() => {
    return () => {
      stopAllPageMedia({ detachStreams: true });
    };
  }, []);

  const openHappeningItem = (item: HappeningItem) => {
    happeningRailRef.current?.querySelectorAll<HTMLVideoElement>("video").forEach((video) => {
      try { video.pause(); } catch { /* ignore */ }
    });
    const idx = happening.findIndex((entry) => entry.id === item.id);
    if (idx >= 0) {setSideOpen(false);setHappeningViewerIndex(idx);}
  };

  useEffect(() => {
    if (!openPostId || isLoading) return;
    if (openedPostDeepLinkRef.current === openPostId) {
      const next = new URLSearchParams(searchParams);
      if (next.has("post")) {
        next.delete("post");
        setSearchParams(next, { replace: true });
      }
      return;
    }
    const idx = posts.findIndex((p: any) => p.itemType === "post" && p.id === openPostId);
    if (idx < 0) return;
    openedPostDeepLinkRef.current = openPostId;
    openPostItem(idx);
    const next = new URLSearchParams(searchParams);
    next.delete("post");
    setSearchParams(next, { replace: true });
  }, [openPostId, isLoading, posts, searchParams, setSearchParams]);

  const peopleRow = (trending.length > 0 || liveNow.length > 0) && (
    <div className="flex max-w-full min-w-0 items-start gap-3 overflow-x-auto overscroll-x-contain touch-pan-x px-1 pt-1.5 pb-2 scrollbar-hide">
      <button
        onClick={() => navigate("/profile")}
        className="flex w-[3.65rem] shrink-0 flex-col items-center gap-1.5"
        aria-label="Open your profile"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-xl font-light text-foreground shadow-sm ring-2 ring-primary/70 ring-offset-2 ring-offset-background">+</div>
        <span className="w-full truncate text-center text-[10px] font-semibold leading-none text-foreground/80">You</span>
      </button>

      {liveNow.map((s) => (
        <button
          key={s.id}
          onClick={() => navigate(liveSessionRoute(s))}
          className="flex w-[3.65rem] shrink-0 flex-col items-center gap-1.5"
        >
          <div className="relative h-12 w-12 overflow-hidden rounded-full bg-muted ring-[3px] ring-red-600 motion-safe:animate-pulse ring-offset-2 ring-offset-background">
            {s.host_avatar_url ? (
              <img src={s.host_avatar_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs font-bold text-foreground">
                {(s.host_display_name || "?")[0]?.toUpperCase()}
              </div>
            )}
          </div>
          <span className="rounded-full bg-red-600 px-2 py-0.5 text-[8px] font-extrabold uppercase tracking-wide text-white">{s.circle_id ? "Circle LIVE" : "Feed LIVE"}</span>
        </button>
      ))}

      {trending.filter(c => !liveNow.some(s => s.host_user_id === c.user_id)).map((c) => (
        <button
          key={c.user_id}
          onClick={() => navigate(`/artist/${c.user_id}`)}
          className="flex w-[3.65rem] shrink-0 flex-col items-center gap-1.5"
        >
          <div className="h-12 w-12 overflow-hidden rounded-full bg-muted ring-1 ring-border ring-offset-2 ring-offset-background">
            {c.avatar_url ? (
              <img src={c.avatar_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs font-bold text-foreground">
                {(c.display_name || "?")[0]?.toUpperCase()}
              </div>
            )}
          </div>
          <span className="w-full truncate text-center text-[10px] font-semibold leading-none text-foreground/80">
            {c.display_name || "Artist"}
          </span>
        </button>
      ))}
    </div>
  );

  const happeningRail = (compact: boolean) => (
    <>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 className={`${compact ? "text-sm" : "text-[15px]"} font-bold tracking-tight text-foreground`}>Happening now</h2>
          <p className="mt-0.5 text-[11px] font-medium text-muted-foreground">Live moments, updates and community activity</p>
        </div>
      </div>
      {happeningLoading ? (
        <div className="rounded-2xl border border-border bg-card px-4 py-5 text-center text-xs font-medium text-muted-foreground shadow-sm">Loading activity…</div>
      ) : happening.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-4 py-5 text-center text-xs font-medium text-muted-foreground shadow-sm">Nothing happening yet</div>
      ) : compact ? (
        <div
          ref={happeningRailRef}
          className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-hide"
          onScroll={syncHappeningPreview}
          onTouchEnd={syncHappeningPreview}
        >
          {happening.map((item) => (
            <div
              key={item.id}
              data-happening-id={item.id}
              data-happening-video={item.mediaType === "video" && Boolean(item.previewVideoUrl) ? "true" : "false"}
              className="shrink-0"
            >
              <HappeningThumbCard
                item={item}
                compact
                previewActive={item.id === activeHappeningId}
                onOpen={() => openHappeningItem(item)}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">
          {happening.map((item) => (
            <HappeningThumbCard
              key={item.id}
              item={item}
              previewActive={item.id === activeHappeningId}
              onOpen={() => openHappeningItem(item)}
            />
          ))}
        </div>
      )}
    </>
  );

  const postsColumn = () => (
    <>
      {!savedOnly && <LiveGamesRail />}
      {!savedOnly && liveNow.map((s) => (
        <LiveNowCard key={s.id} session={s} onOpen={() => navigate(`/live/${s.id}`)} />
      ))}
      {posts.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
          <div>
            <p className="text-sm font-bold text-foreground">{savedOnly?"No saved posts yet":"Your feed is ready"}</p>
            <p className="mt-1 text-xs font-medium text-muted-foreground">{savedOnly?"Bookmark a picture or video from its share menu.":"Create the first post and start the conversation."}</p>
          </div>
          {!savedOnly && <button
            onClick={() => window.dispatchEvent(new Event("open-create-post"))}
            className="rounded-full bg-primary px-5 py-2.5 text-xs font-bold text-primary-foreground shadow-sm transition active:scale-[0.98]"
          >
            Create post
          </button>}
        </div>
      ) : (
        posts.map((item: any, i: number) => (
          <FeedThumbCard
            key={item.id}
            post={item}
            onOpen={() => openPostItem(i)}
            pressHoldMs={isDesktop ? 350 : undefined}
            autoPlayMuted={isDesktop}
          />
        ))
      )}
    </>
  );

  return (
    <div className="relative flex h-[100dvh] w-full min-w-0 flex-col overflow-hidden overscroll-none bg-background text-foreground lg:h-[calc(100dvh-3.5rem-1.5rem)] lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:shadow-sm">
      <FlagBackground className="opacity-35 dark:opacity-45 lg:opacity-20" />

      <header className="absolute left-0 right-0 top-0 z-40 border-b border-border/80 bg-background/95 px-3 pb-2 pt-[calc(env(safe-area-inset-top)+0.55rem)] shadow-[0_1px_0_rgba(0,0,0,0.03)] backdrop-blur-xl lg:hidden">
        <div className="flex items-center gap-2 text-foreground">
          <img src={yajLogo} alt="YAJ" className="-my-3 h-16 w-auto shrink-0" />
          <div className="min-w-0 flex-1" />
          <button onClick={() => navigate("/search")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted/80 transition active:scale-95 active:bg-muted" aria-label="Search">
            <Search className="h-[1.05rem] w-[1.05rem]" strokeWidth={2.3} />
          </button>
          <button onClick={() => navigate("/circle")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted/80 transition active:scale-95 active:bg-muted" aria-label="My Circle">
            <Users className="h-[1.05rem] w-[1.05rem]" strokeWidth={2.3} />
          </button>
          <IncognitoHeaderButton className="!h-9 !w-9 !border-0 !bg-muted/80" />
          <button onClick={() => navigate("/messages")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted/80 transition active:scale-95 active:bg-muted" aria-label="Messages">
            <MessageCircle className="h-[1.05rem] w-[1.05rem]" strokeWidth={2.3} />
          </button>
          <NotificationBell />
        </div>
      </header>

      {isLoading ? (
        <div className="relative z-10 flex h-full items-center justify-center pt-16">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
        </div>
      ) : (
        <>
          <div ref={mobileFeedScrollRef} className="relative z-10 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-24 pt-[calc(env(safe-area-inset-top)+4.4rem)] scrollbar-hide lg:hidden">
            {(trending.length > 0 || liveNow.length > 0) && (
              <section className="mb-5 rounded-2xl border border-border/80 bg-card/95 px-3 pb-3 pt-4 shadow-sm backdrop-blur-sm">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h1 className="text-[15px] font-bold tracking-tight text-foreground">Your community</h1>
                    <p className="mt-0.5 text-[11px] font-medium text-muted-foreground">People and live rooms to check in on</p>
                  </div>
                </div>
                {peopleRow}
              </section>
            )}



            <section>
              <div className="mb-3 flex items-end justify-between px-0.5">
                <div>
                  <h2 className="text-[15px] font-bold tracking-tight text-foreground">{savedOnly?"Saved posts":"Latest posts"}</h2>
                  <p className="mt-0.5 text-[11px] font-medium text-muted-foreground">Updates from the YAJ community</p>
                </div>
              </div>
              <div className="space-y-4">{postsColumn()}</div>
            </section>
          </div>

          <div className="relative z-10 hidden min-h-0 flex-1 flex-col overflow-hidden p-4 lg:flex">
            {(trending.length > 0 || liveNow.length > 0) && (
              <section className="mb-4 shrink-0 rounded-2xl border border-border/70 bg-background/70 p-3 shadow-sm">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h1 className="text-base font-bold tracking-tight text-foreground">Your community</h1>
                    <p className="text-xs font-medium text-muted-foreground">People and live rooms to check in on</p>
                  </div>
                </div>
                {peopleRow}
              </section>
            )}

            <div className="grid min-h-0 flex-1 grid-cols-[minmax(210px,280px)_minmax(0,1fr)] gap-4 overflow-hidden">
              <aside className="overflow-y-auto rounded-2xl border border-border/70 bg-background/70 p-3 scrollbar-hide">
                {happeningRail(false)}
              </aside>

              <main ref={desktopFeedScrollRef} className="min-w-0 overflow-y-auto rounded-2xl border border-border/70 bg-background/55 p-4 scrollbar-hide">
                <div className="mb-4">
                  <h2 className="text-base font-bold tracking-tight text-foreground">Latest posts</h2>
                  <p className="mt-0.5 text-xs font-medium text-muted-foreground">Updates from the YAJ community</p>
                </div>
                <div className="space-y-4">{postsColumn()}</div>
              </main>
            </div>
          </div>
        </>
      )}

      {!viewer && happeningViewerIndex===null && <div className="absolute right-0 top-[42%] z-30 lg:hidden">
        <button type="button" aria-label="Happening" onClick={()=>setSideOpen(v=>!v)} className="flex flex-col items-center gap-1 rounded-l-2xl bg-primary px-2 py-3 text-primary-foreground shadow-lg"><Sparkles className="h-5 w-5"/><span className="text-[10px] font-bold [writing-mode:vertical-rl]">Happening</span></button>
      </div>}
      {sideOpen && !viewer && happeningViewerIndex===null && <div className="absolute inset-0 z-50 bg-black/40 lg:hidden" onClick={()=>setSideOpen(false)}><aside className="absolute right-0 top-[calc(env(safe-area-inset-top)+4rem)] bottom-20 w-[min(82vw,320px)] overflow-y-auto rounded-l-2xl bg-background p-4 shadow-xl" onClick={e=>e.stopPropagation()}><button aria-label="Close Happening" onClick={()=>setSideOpen(false)} className="mb-3 ml-auto block"><X className="h-5 w-5"/></button>{happeningRail(false)}</aside></div>}
      {!viewer && <button type="button" aria-label={savedOnly?"All posts":"Saved posts"} onClick={()=>{setSearchParams(savedOnly?{}:{saved:"1"});}} className="absolute left-3 bottom-24 z-30 flex items-center gap-1 rounded-full border bg-background px-3 py-2 text-xs font-bold shadow-lg"><Bookmark className="h-4 w-4"/>{savedOnly?"All posts":"Saved"}</button>}
      {happeningViewerIndex !== null && happening.length > 0 && (
        <HappeningFullscreenViewer
          items={happening}
          startIndex={happeningViewerIndex}
          onClose={() => setHappeningViewerIndex(null)}
        />
      )}

      {viewer && posts.length > 0 && (
        isDesktop ? (
          <DesktopPostDetail
            items={posts}
            startIndex={viewer.index}
            onClose={closeViewer}
            happeningItems={happening}
            onOpenHappening={openHappeningItem}
          />
        ) : (
          <FeedFullscreenViewer
            items={posts}
            startIndex={viewer.index}
            currentUserId={user?.id}
            onClose={closeViewer}
            happeningItems={happening}
            onOpenHappening={openHappeningItem}
          />
        )
      )}
    </div>
  );
};

export default FeedPage;
