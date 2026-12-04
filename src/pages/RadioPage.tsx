import { useEffect, useState, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Play,
  Pause,
  Heart,
  Share2,
  MessageCircle,
  MoreHorizontal,
  SkipForward,
  SkipBack,
  ChevronDown,
  Music,
  Send,
  Search,
  Shuffle,
  Volume2,
  VolumeX,
  Library,
  Upload,
  RadioTower,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useRadio } from "@/contexts/RadioContext";
import { GENRES } from "@/lib/genres";
import { useLikes } from "@/hooks/use-likes";
import { toast } from "@/hooks/use-toast";
import RadioShareSheet from "@/components/RadioShareSheet";
import RadioMoreSheet from "@/components/RadioMoreSheet";
import YajRadioWordmark from "@/components/YajRadioWordmark";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import BoostAdOverlay from "@/components/BoostAdOverlay";
import RadioWelcomeSheet from "@/components/radio/RadioWelcomeSheet";

const RADIO_GENRE_FILTERS = ["All", ...GENRES.filter((g) => g !== "Beats")];
// Original YAJ editorial illustrations: independent of user-uploaded album covers.
const GENRE_ART: Record<string, { bg: string; ink: string; accent: string; skin: string; kind: string }> = {
  "All": { bg: "#E3F4ED", ink: "#164B44", accent: "#31A894", skin: "#B97851", kind: "dj" },
  "Country": { bg: "#F8E8CE", ink: "#644226", accent: "#D39543", skin: "#E3A879", kind: "guitar" },
  "R&B & Soul": { bg: "#F3E4F5", ink: "#603667", accent: "#B777B8", skin: "#8C5035", kind: "singer" },
  "Gospel": { bg: "#FFF0C9", ink: "#73501D", accent: "#E3A64B", skin: "#A96845", kind: "choir" },
  "Future Pop": { bg: "#FCE6E2", ink: "#8A3A43", accent: "#ED8D87", skin: "#E6AA85", kind: "singer" },
  "Hip Hop/Rap": { bg: "#E9E4FA", ink: "#4D397C", accent: "#8D79C9", skin: "#855039", kind: "rapper" },
  "Rock": { bg: "#F7DFDA", ink: "#7A3631", accent: "#D86C55", skin: "#D69B73", kind: "guitar" },
  "Jazz": { bg: "#E1EEF9", ink: "#234E70", accent: "#68A4CE", skin: "#986044", kind: "sax" },
  "Electronic": { bg: "#DDF1EF", ink: "#215D62", accent: "#54B6B5", skin: "#C88761", kind: "dj" },
  "Classical": { bg: "#F0E9DC", ink: "#56483A", accent: "#BCA47E", skin: "#D6A184", kind: "piano" },
  "Haitian": { bg: "#E2ECFA", ink: "#344B83", accent: "#DF776D", skin: "#875238", kind: "drum" },
  "Afrobeat": { bg: "#F8EACD", ink: "#6D471D", accent: "#DDA34D", skin: "#75442E", kind: "drum" },
  "Latin Music": { bg: "#FBE6D9", ink: "#8A432C", accent: "#E58C55", skin: "#BF7850", kind: "drum" },
  "Reggae": { bg: "#E5EFCE", ink: "#45602E", accent: "#8FAE51", skin: "#865235", kind: "guitar" },
};
function GenreIllustration({ art }: { art: typeof GENRE_ART[string] }) {
  const { ink, accent, skin, kind } = art;
  const guitar = kind === "guitar";
  const dj = kind === "dj";
  const drum = kind === "drum";
  const piano = kind === "piano";
  const sax = kind === "sax";
  const choir = kind === "choir";
  return (
    <svg aria-hidden="true" viewBox="0 0 180 120" className="h-full w-full" fill="none">
      <ellipse cx="108" cy="110" rx="66" ry="7" fill={ink} opacity=".09" />
      <circle cx="116" cy="61" r="49" fill={accent} opacity=".23" />
      <path d="M17 79Q33 65 48 79M141 21q10-10 21 0" stroke={accent} strokeWidth="3" strokeLinecap="round" />
      <circle cx="36" cy="39" r="4" fill={accent} />
      <path d="M153 44v-14l9-3v13" stroke={ink} strokeWidth="2.5" strokeLinecap="round" opacity=".55"/>
      <ellipse cx="149" cy="45" rx="5" ry="3" fill={ink} opacity=".55"/>
      {choir && <g opacity=".8"><circle cx="62" cy="48" r="12" fill={skin}/><path d="M45 91V73q17-21 34 0v18" fill={accent}/><circle cx="146" cy="46" r="12" fill="#C78C67"/><path d="M129 91V72q17-20 34 0v19" fill={accent}/></g>}
      <path d="M80 108 84 72q4-16 24-17 23 0 31 17l9 36" fill={accent}/>
      <path d="M101 54v10q8 8 16 0V51" fill={skin}/>
      <ellipse cx="109" cy="38" rx="19" ry="23" fill={skin}/>
      <path d="M91 39q-7-25 13-28 24-5 25 23l-8-10q-12 8-30 7" fill={ink}/>
      {kind === "rapper" && <path d="M88 27q1-18 22-18 21 0 23 18h-17l-29 5z" fill={ink}/>}
      {kind === "guitar" && <path d="M83 24h51l-10-6-4-14H99l-5 14z" fill={ink}/>}
      {dj && <g stroke={ink} strokeWidth="5"><path d="M88 39v-8a21 21 0 0 1 42 0v8"/><path d="M88 35v13m42-13v13" strokeLinecap="round"/></g>}
      <circle cx="102" cy="39" r="1.6" fill={ink}/><circle cx="116" cy="39" r="1.6" fill={ink}/>
      <path d="M104 48q5 4 10-1" stroke={ink} strokeWidth="1.7" strokeLinecap="round"/>
      <path d="M90 72 73 91 99 98M133 72l15 17-21 8" stroke={skin} strokeWidth="12" strokeLinecap="round" strokeLinejoin="round"/>
      {guitar ? <g transform="rotate(-24 113 91)"><path d="M101 74q-14-9-20 1-4 8 2 15-13 12-4 22 11 10 22-1 12 4 16-8 4-13-10-16z" fill="#FFF6DD" stroke={ink} strokeWidth="2"/><rect x="102" y="84" width="56" height="8" rx="3" fill={ink}/><circle cx="99" cy="94" r="7" fill={ink}/><path d="M93 87h66m-66 4h66" stroke="#D9B77F" strokeWidth="1"/></g>
      : dj || piano ? <g><rect x="61" y="88" width="104" height="26" rx="5" fill={ink}/>{dj ? <><circle cx="83" cy="101" r="10" fill="#F6F1E7"/><circle cx="143" cy="101" r="10" fill="#F6F1E7"/><circle cx="83" cy="101" r="3" fill={accent}/><circle cx="143" cy="101" r="3" fill={accent}/><path d="M103 95v12m10-12v12m10-12v12" stroke={accent} strokeWidth="2"/></> : Array.from({length:10},(_,i)=><rect key={i} x={66+i*9} y="92" width="7" height="17" rx="1" fill="#FFF9EF"/>)}</g>
      : drum ? <g><path d="M88 91l5 24h29l6-24" fill={ink}/><ellipse cx="108" cy="91" rx="21" ry="7" fill="#FFF0CF" stroke={ink} strokeWidth="2"/><path d="m94 97 9 15 10-15 9 15" stroke={accent} strokeWidth="2"/></g>
      : sax ? <g><path d="m117 49 9 11v33q0 15-13 15-15 0-15-14v-7" stroke="#D99C35" strokeWidth="8" strokeLinecap="round"/><path d="m90 84 16 0-3 10H94z" fill="#F2C46B" stroke={ink} strokeWidth="1.5"/><path d="M121 72h6m-6 8h6m-6 8h6" stroke={ink} strokeWidth="2"/></g>
      : <g><path d="m83 91 34-44" stroke={ink} strokeWidth="6" strokeLinecap="round"/><rect x="109" y="41" width="18" height="11" rx="5" transform="rotate(-48 118 46)" fill={ink}/><path d="M79 97l-7 10" stroke={ink} strokeWidth="2"/></g>}
    </svg>
  );
}
type Taste = Record<string, number>;
const tasteKey = (kind: string, value: string) => kind + ":" + value.toLowerCase();
function readTaste(key: string): Taste {
  try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch { return {}; }
}

const SEEK_WAVE_BARS = Array.from({ length: 88 }, (_, index) => {
  const seed = (index * 17 + 23) % 100;
  return 28 + (seed % 48);
});

const formatTime = (s: number) => {
  if (!s || !isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
};

interface RadioComment {
  id: string;
  text: string;
  timestamp: number;
  createdAt: Date;
  author: string;
  userId: string;
}

const RadioPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    isPlaying,
    currentTrack,
    queue,
    allTracks,
    catalogTracks,
    stationMode,
    toggle,
    skip,
    previous,
    playTrack,
    setGenreFilter,
    activeGenre,
    loading,
    currentTime,
    duration,
    seek,
    fetchRadioSongs,
    volume,
    setVolume,
    shuffled,
    toggleShuffle,
    songPlayCount,
    resetSongPlayCount,
  } = useRadio();

  useEffect(() => {
    void fetchRadioSongs();
  }, [fetchRadioSongs, user?.id]);

  const songIds = allTracks.filter((s) => s.source !== "podcast").map((s) => s.id);
  const podcastIds = allTracks.filter((s) => s.source === "podcast").map((s) => s.id);
  const songLikes = useLikes("song", songIds);
  const podcastLikes = useLikes("podcast", podcastIds);

  const [shareOpen, setShareOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [radioSearchQuery, setRadioSearchQuery] = useState("");
  const [showRadioSearch, setShowRadioSearch] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [commentText, setCommentText] = useState("");
  const [comments, setComments] = useState<Record<string, RadioComment[]>>({});
  const [commentsLoading, setCommentsLoading] = useState(false);
  const commentInputRef = useRef<HTMLInputElement>(null);
  const swipeStartX = useRef<number | null>(null);
  const swipeStartY = useRef<number | null>(null);
  const seekGestureLockRef = useRef(false);

  const preferenceKey = "yaj-radio-taste:" + (user?.id || "guest");
  const [taste, setTaste] = useState<Taste>(() => readTaste(preferenceKey));
  const tasteOwner = useRef(preferenceKey);
  const listenedRef = useRef("");
  const [browseGenre, setBrowseGenre] = useState<string | null>(null);
  useEffect(() => {
    tasteOwner.current = preferenceKey;
    setTaste(readTaste(preferenceKey));
    listenedRef.current = "";
  }, [preferenceKey]);
  const remember = (genre: string, artist: string, weight: number) => {
    const key = preferenceKey;
    setTaste(prev => {
      const next = { ...prev };
      for (const k of [genre && genre !== "All" ? tasteKey("genre", genre) : "", artist ? tasteKey("artist", artist) : ""].filter(Boolean)) {
        next[k] = Math.min(1000, (next[k] || 0) + weight);
      }
      try { if (tasteOwner.current === key) localStorage.setItem(key, JSON.stringify(next)); } catch {}
      return next;
    });
  };
  useEffect(() => {
    if (stationMode || !currentTrack || currentTrack.source !== "song") return;
    if (listenedRef.current && listenedRef.current !== currentTrack.id && currentTime < 2) listenedRef.current = "";
    if (!isPlaying || currentTime < 15 || listenedRef.current === currentTrack.id) return;
    listenedRef.current = currentTrack.id;
    remember(currentTrack.genre, currentTrack.artist_name, 3);
  }, [currentTrack?.id, currentTime, isPlaying, stationMode, preferenceKey]);
  const recommended = useMemo(() => catalogTracks.filter(t => t.audio_url && t.id !== currentTrack?.id)
    .map(t => ({ t, score: (taste[tasteKey("genre", t.genre)] || 0) + 2 * (taste[tasteKey("artist", t.artist_name)] || 0) }))
    .filter(x => x.score > 0).sort((a,b) => b.score - a.score).slice(0, 8).map(x => x.t), [catalogTracks, taste, currentTrack?.id]);

  const trackComments = currentTrack ? comments[currentTrack.id] || [] : [];

  useEffect(() => {
    if (!currentTrack) return;
    let active = true;
    setCommentsLoading(true);
    void (async () => {
      const { data, error } = await (supabase as any)
        .from("radio_comments")
        .select("id,user_id,text,playback_seconds,created_at")
        .eq("track_type", currentTrack.source === "podcast" ? "podcast" : "song")
        .eq("track_id", currentTrack.id)
        .order("created_at", { ascending: true })
        .limit(200);

      if (error) {
        if (active) setCommentsLoading(false);
        return;
      }

      const rows = data || [];
      const userIds = Array.from(new Set(rows.map((row: any) => row.user_id).filter(Boolean)));
      const { data: profiles } = userIds.length
        ? await (supabase as any)
            .from("profiles")
            .select("user_id,display_name")
            .in("user_id", userIds)
        : { data: [] };

      const names = new Map((profiles || []).map((p: any) => [p.user_id, p.display_name || "YAJ listener"]));
      const mapped = rows.map((row: any) => ({
        id: row.id,
        text: row.text,
        timestamp: Number(row.playback_seconds || 0),
        createdAt: new Date(row.created_at),
        author: row.user_id === user?.id ? "You" : names.get(row.user_id) || "YAJ listener",
        userId: row.user_id,
      }));

      if (active) {
        setComments((current) => ({ ...current, [currentTrack.id]: mapped }));
        setCommentsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [currentTrack?.id, currentTrack?.source, user?.id]);
  const sliderValue = isSeeking ? (seekPreview ?? currentTime) : currentTime;
  const progressRatio = duration > 0 ? Math.min(1, Math.max(0, sliderValue / duration)) : 0;
  const waveBars = useMemo(() => SEEK_WAVE_BARS, []);
  const seekAreaRef = useRef<HTMLDivElement>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const upNext = queue.slice(0, 4);

  const searchMatches = useMemo(() => {
    const q = radioSearchQuery.trim().toLowerCase();
    const pool = catalogTracks.filter(t => t.audio_url && (!browseGenre || browseGenre === "All" || t.genre === browseGenre));
    if (!q) return browseGenre ? pool : [];
    const rank = (t: typeof pool[number]) => {
      const fields = [t.title, t.artist_name, t.album, t.genre].map(v => (v || "").toLowerCase());
      return fields.some(v => v.startsWith(q)) ? 0 : fields.some(v => v.split(/\s+/).some(w => w.startsWith(q))) ? 1 : fields.some(v => v.includes(q)) ? 2 : 3;
    };
    return pool.filter(t => rank(t) < 3).sort((a,b) => rank(a)-rank(b) || a.title.localeCompare(b.title)).slice(0, 60);
  }, [catalogTracks, radioSearchQuery, browseGenre]);
  const openSearch = () => { setRadioSearchQuery(""); setBrowseGenre(null); setShowRadioSearch(true); };
  const chooseTrack = (t: typeof catalogTracks[number]) => {
    remember(t.genre, t.artist_name, 2);
    playTrack(t);
    setShowRadioSearch(false);
  };
  const genreCards = Array.from(new Set([...RADIO_GENRE_FILTERS.filter(g => g !== "All Music"), ...catalogTracks.map(t => t.genre).filter(g => Boolean(g) && g !== "All Music")]));
  const renderTrackRows = (tracks: typeof catalogTracks) => (
    <div className="space-y-1">
      {tracks.map(t => (
        <button key={t.id} type="button" onClick={() => chooseTrack(t)} className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-muted">
          <img src={t.cover_url} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{t.title}</span><span className="block truncate text-xs text-muted-foreground">{t.artist_name} · {t.genre}</span></span>
          <Play className="h-5 w-5 shrink-0 text-primary" />
        </button>
      ))}
    </div>
  );
  const searchScreen = (
    <div className="min-h-[65dvh] bg-background pb-32 text-foreground">
      <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <button type="button" onClick={() => { setShowRadioSearch(false); setRadioSearchQuery(""); setBrowseGenre(null); }} aria-label="Close radio search" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted"><ChevronDown className="h-5 w-5" /></button>
        <div className="relative flex-1"><Search className="absolute left-3 top-3 h-5 w-5 text-muted-foreground" />
          <input value={radioSearchQuery} onChange={e => { setRadioSearchQuery(e.target.value); setBrowseGenre(null); }} placeholder="Search songs, artists or albums" className="h-11 w-full rounded-full bg-muted pl-10 pr-10 text-sm outline-none focus:ring-2 focus:ring-primary/30" />
          {radioSearchQuery && <button type="button" onClick={() => setRadioSearchQuery("")} aria-label="Clear search" className="absolute right-3 top-3"><X className="h-5 w-5" /></button>}
        </div>
      </div>
      <div className="px-4 pt-5">
        {radioSearchQuery.trim() || browseGenre ? <>
          <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-black">{browseGenre || "Search results"}</h2>{browseGenre && <button type="button" onClick={() => setBrowseGenre(null)} className="text-xs font-bold text-primary">All categories</button>}</div>
          {renderTrackRows(searchMatches)}
          {!searchMatches.length && <p className="py-8 text-center text-sm text-muted-foreground">No matching songs yet.</p>}
        </> : <>
          {recommended.length > 0 && <section className="mb-6"><h2 className="mb-3 text-lg font-black">Recommended for you</h2>{renderTrackRows(recommended.slice(0, 4))}</section>}
          <div className="mb-4"><YajRadioWordmark size="md" /><p className="mt-1 text-xs text-muted-foreground">Find your sound. Explore every genre.</p></div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {genreCards.map(genre => {
              const art = GENRE_ART[genre] || GENRE_ART.All;
              return <button key={genre} type="button" onClick={() => { setBrowseGenre(genre); remember(genre, "", 1); }} className="relative flex min-h-[158px] flex-col overflow-hidden rounded-[22px] p-3 text-left shadow-sm transition active:scale-[0.98] sm:min-h-[180px]" style={{ backgroundColor: art.bg, color: art.ink }}>
                <span className="relative z-10 text-[15px] font-black leading-tight sm:text-lg">{genre === "All" ? "All Music" : genre}</span>
                <span className="relative mt-1 text-[9px] font-semibold uppercase tracking-wider opacity-70">YAJ Radio</span>
                <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[112px] sm:h-[130px]"><GenreIllustration art={art} /></span>
              </button>;
            })}
          </div>
        </>}
      </div>
      {currentTrack && !stationMode && <div className="sticky bottom-0 mx-3 mt-5 flex items-center gap-3 rounded-2xl border border-border bg-card p-2 shadow-lg"><img src={currentTrack.cover_url} alt="" className="h-10 w-10 rounded-lg object-cover" /><button type="button" onClick={() => setShowRadioSearch(false)} className="min-w-0 flex-1 text-left"><span className="block truncate text-xs font-bold">{currentTrack.title}</span><span className="block truncate text-xs text-muted-foreground">{currentTrack.artist_name}</span></button><button type="button" onClick={toggle} aria-label={isPlaying ? "Pause" : "Play"} className="p-2">{isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}</button></div>}
    </div>
  );

  const seekByClientX = (clientX: number) => {
    const rect = seekAreaRef.current?.getBoundingClientRect();
    if (!rect || !duration) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const value = ratio * duration;
    setSeekPreview(value);
    seek(value);
  };

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    seekGestureLockRef.current = true;
    activePointerIdRef.current = e.pointerId;
    seekAreaRef.current?.setPointerCapture(e.pointerId);
    setIsSeeking(true);
    seekByClientX(e.clientX);
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isSeeking || activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    seekByClientX(e.clientX);
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    seekByClientX(e.clientX);
    setIsSeeking(false);
    setSeekPreview(null);
    activePointerIdRef.current = null;
    seekGestureLockRef.current = false;
  };

  const handlePostComment = async () => {
    if (!commentText.trim() || !currentTrack) return;
    if (!user) {
      toast({ title: "Sign in to comment" });
      return;
    }

    const text = commentText.trim().slice(0, 1000);
    const { data, error } = await (supabase as any)
      .from("radio_comments")
      .insert({
        user_id: user.id,
        track_type: currentTrack.source === "podcast" ? "podcast" : "song",
        track_id: currentTrack.id,
        text,
        playback_seconds: Math.max(0, Math.floor(currentTime || 0)),
      })
      .select("id,user_id,text,playback_seconds,created_at")
      .single();

    if (error) {
      toast({ title: "Could not post comment", description: error.message, variant: "destructive" });
      return;
    }

    const newComment: RadioComment = {
      id: data.id,
      text: data.text,
      timestamp: Number(data.playback_seconds || 0),
      createdAt: new Date(data.created_at),
      author: "You",
      userId: user.id,
    };
    setComments((prev) => ({
      ...prev,
      [currentTrack.id]: [...(prev[currentTrack.id] || []), newComment],
    }));
    setCommentText("");
    toast({ title: "Comment posted!" });
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center lg:min-h-[calc(100dvh-3.5rem-1.5rem)]">
        <div className="text-sm text-muted-foreground">Loading radio...</div>
      </div>
    );
  }

  if (showRadioSearch) return <>{searchScreen}<BoostAdOverlay songPlayCount={songPlayCount} onAdComplete={resetSongPlayCount} interval={3} /></>;

  if (!currentTrack) {
    return (
      <div className="flex min-h-screen flex-col bg-background px-4 pt-4 lg:min-h-[calc(100dvh-3.5rem-1.5rem)] lg:rounded-xl lg:border lg:border-border lg:bg-card lg:p-6">
        <RadioWelcomeSheet
          onStartListening={() => {}}
          onCreateStation={() => navigate("/radio/stations")}
        />
        <div className="mb-5 grid min-h-11 w-full grid-cols-[44px_1fr_44px] items-center">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card lg:hidden"
            aria-label="Back"
          >
            <ChevronDown className="h-5 w-5 text-muted-foreground" />
          </button>
          <div className="flex items-center justify-center">
            <YajRadioWordmark size="sm" className="leading-none" />
          </div>
          <button type="button" onClick={openSearch} aria-label="Search radio" className="flex h-11 w-11 items-center justify-center rounded-full bg-muted"><Search className="h-5 w-5" /></button>
        </div>
        <div className="mb-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => navigate("/my-songs?upload=1")}
            className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left"
          >
            <Upload className="h-4 w-4 text-primary" />
            <span className="text-[12px] font-bold">Add Song</span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/library")}
            className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left"
          >
            <Library className="h-4 w-4 text-primary" />
            <span className="text-[12px] font-bold">My Library</span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/radio/stations")}
            className="col-span-2 flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-3 py-3 text-left"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <RadioTower className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-black">Radio Stations</span>
              <span className="block text-[10px] text-muted-foreground">Browse stations or create your own</span>
            </span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => navigate("/radio/stations")}
          className="mb-5 flex w-full items-center justify-between rounded-2xl border border-primary/20 bg-primary/5 px-4 py-4 text-left"
        >
          <span>
            <span className="block text-sm font-black">Browse YAJ Radio Stations</span>
            <span className="mt-0.5 block text-[11px] text-muted-foreground">Choose a creator station or create your own.</span>
          </span>
          <RadioTower className="h-5 w-5 text-primary" />
        </button>
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
          <Music className="mb-3 h-10 w-10 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            No songs on radio{activeGenre !== "All" ? ` for ${activeGenre}` : ""} yet
          </p>
          <button
            type="button"
            onClick={() => navigate("/my-songs?upload=1")}
            className="mt-4 rounded-full bg-gradient-to-r from-[#A855F7] via-[#EC4899] to-[#14B8A6] px-4 py-2 text-xs font-bold text-white"
          >
            Be the first — Add Song
          </button>
        </div>
      </div>
    );
  }

  const track = currentTrack;
  const activeLikes = track.source === "podcast" ? podcastLikes : songLikes;
  const likeCount = activeLikes.getLikeCount(track.id);
  const liked = activeLikes.isLiked(track.id);

  const coverBlock = (
    <AnimatePresence mode="wait">
      <motion.div
        key={track.id}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.3 }}
        className="relative mx-auto aspect-square w-full max-w-md overflow-hidden rounded-2xl bg-muted shadow-sm lg:mx-0 lg:max-w-none lg:h-full lg:max-h-[min(640px,calc(100dvh-8rem))] lg:aspect-auto"
        onTouchStart={(e) => {
          if (seekGestureLockRef.current) return;
          const target = e.target as HTMLElement;
          if (target.closest('[role="slider"]') || target.closest(".seek-area")) return;
          swipeStartX.current = e.touches[0].clientX;
          swipeStartY.current = e.touches[0].clientY;
        }}
        onTouchMove={(e) => {
          if (seekGestureLockRef.current) return;
          const target = e.target as HTMLElement;
          if (target.closest('[role="slider"]') || target.closest(".seek-area")) {
            swipeStartX.current = null;
            swipeStartY.current = null;
          }
        }}
        onTouchEnd={(e) => {
          if (seekGestureLockRef.current) {
            swipeStartX.current = null;
            swipeStartY.current = null;
            return;
          }
          if (swipeStartX.current === null || swipeStartY.current === null) return;
          const diffX = e.changedTouches[0].clientX - swipeStartX.current;
          const diffY = e.changedTouches[0].clientY - swipeStartY.current;
          swipeStartX.current = null;
          swipeStartY.current = null;
          if (diffY > 80 && Math.abs(diffX) < Math.abs(diffY)) {
            navigate(-1);
            return;
          }
          if (Math.abs(diffX) > 60) {
            if (diffX < 0) skip();
            else previous();
          }
        }}
      >
        <img src={track.cover_url} alt={track.title} className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-black/15" />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <button
            type="button"
            onClick={toggle}
            className="pointer-events-auto flex h-16 w-16 items-center justify-center rounded-full border border-white/20 bg-black/35 backdrop-blur-md transition hover:bg-black/50 lg:h-20 lg:w-20"
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? (
              <Pause className="h-7 w-7 text-white lg:h-8 lg:w-8" />
            ) : (
              <Play className="ml-1 h-7 w-7 text-white lg:h-8 lg:w-8" />
            )}
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  );

  const controlsBlock = (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="mb-4">
        <h2 className="text-2xl font-black leading-tight tracking-tight text-foreground lg:text-3xl">{track.title}</h2>
        <p className="mt-1 text-sm font-medium text-muted-foreground lg:text-base">
          {track.artist_name}
          {(track as any).album ? ` · ${(track as any).album}` : ""}
        </p>
        <span className="mt-2 inline-block rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
          {track.genre}
        </span>
      </div>

      <div
        ref={seekAreaRef}
        className="seek-area mb-4 select-none touch-none"
        onPointerDown={handleSeekPointerDown}
        onPointerMove={handleSeekPointerMove}
        onPointerUp={handleSeekPointerUp}
        onPointerCancel={handleSeekPointerUp}
      >
        <div className="mb-2 flex items-center justify-between text-[11px] font-semibold">
          <span className="text-foreground/90">{formatTime(sliderValue)}</span>
          <span className="text-muted-foreground">{formatTime(duration)}</span>
        </div>
        <div className="flex h-14 items-end gap-[2px] rounded-xl bg-muted/60 px-1.5 py-2 lg:h-16">
          {waveBars.map((barHeight, index) => {
            const barRatio = (index + 1) / waveBars.length;
            const isPlayed = progressRatio >= barRatio;
            return (
              <div key={index} className="flex flex-1 flex-col items-center justify-end gap-[1px]" style={{ height: "100%" }}>
                <span
                  className="w-full rounded-[1px]"
                  style={{
                    height: `${barHeight}%`,
                    backgroundColor: isPlayed ? "hsl(var(--primary))" : "hsl(var(--primary) / 0.28)",
                  }}
                />
                <span
                  className="w-full rounded-[1px]"
                  style={{
                    height: `${Math.max(15, barHeight * 0.45)}%`,
                    backgroundColor: isPlayed ? "hsl(var(--primary) / 0.55)" : "hsl(var(--primary) / 0.12)",
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="mb-5 flex items-center gap-3">
        <button type="button" onClick={() => setVolume(volume === 0 ? 1 : 0)} className="shrink-0" aria-label="Mute">
          {volume === 0 ? (
            <VolumeX className="h-4 w-4 text-muted-foreground" />
          ) : (
            <Volume2 className="h-4 w-4 text-foreground" />
          )}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(e) => setVolume(Number(e.target.value))}
          className="h-1 flex-1 cursor-pointer accent-primary"
        />
        <button
          type="button"
          onClick={toggleShuffle}
          className={`shrink-0 ${shuffled ? "text-primary" : "text-muted-foreground"}`}
          aria-label="Shuffle"
        >
          <Shuffle className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-5 flex items-center justify-center gap-6">
        <button
          type="button"
          onClick={previous}
          className="flex flex-col items-center gap-1"
          aria-label="Previous song"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-border bg-muted">
            <SkipBack className="h-5 w-5 text-foreground" />
          </span>
          <span className="text-[10px] font-semibold text-muted-foreground">Previous</span>
        </button>
        <button
          type="button"
          onClick={toggle}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[#A855F7] via-[#EC4899] to-[#14B8A6] text-white shadow-sm"
          aria-label={isPlaying ? "Pause" : "Play"}
        >
          {isPlaying ? <Pause className="h-6 w-6" /> : <Play className="ml-0.5 h-6 w-6" />}
        </button>
        <button
          type="button"
          onClick={skip}
          className="flex flex-col items-center gap-1"
          aria-label="Next song"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-border bg-muted">
            <SkipForward className="h-5 w-5 text-foreground" />
          </span>
          <span className="text-[10px] font-semibold text-muted-foreground">Next</span>
        </button>
      </div>

      <div className="grid grid-cols-4 gap-1 border-t border-border pt-4">
        <button
          type="button"
          onClick={() => activeLikes.toggleLike(track.id)}
          className="flex flex-col items-center gap-1 py-1"
        >
          <Heart className={`h-6 w-6 ${liked ? "fill-primary text-primary" : "text-foreground"}`} />
          <span className="text-[10px] font-medium text-muted-foreground">{likeCount || "Like"}</span>
        </button>
        <button type="button" onClick={() => setCommentsOpen(true)} className="flex flex-col items-center gap-1 py-1">
          <MessageCircle className="h-6 w-6 text-foreground" />
          <span className="text-[10px] font-medium text-muted-foreground">Comment</span>
        </button>
        <button type="button" onClick={() => setShareOpen(true)} className="flex flex-col items-center gap-1 py-1">
          <Share2 className="h-6 w-6 text-foreground" />
          <span className="text-[10px] font-medium text-muted-foreground">Share</span>
        </button>
        <button type="button" onClick={() => setMoreOpen(true)} className="flex flex-col items-center gap-1 py-1">
          <MoreHorizontal className="h-6 w-6 text-foreground" />
          <span className="text-[10px] font-medium text-muted-foreground">More</span>
        </button>
      </div>

      {recommended.length > 0 && (
        <section className="mt-6"><h3 className="mb-2 text-sm font-black">Recommended for you</h3>{renderTrackRows(recommended.slice(0, 4))}</section>
      )}
      {upNext.length > 0 && (
        <div className="mt-6">
          <p className="mb-2 text-[11px] font-black uppercase tracking-wider text-muted-foreground">Up next</p>
          <ul className="space-y-2">
            {upNext.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => playTrack(t)}
                  className="flex w-full items-center gap-3 rounded-xl border border-border/60 bg-muted/40 px-2 py-2 text-left transition hover:bg-muted"
                >
                  <img src={t.cover_url} alt="" className="h-11 w-11 rounded-lg object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">{t.title}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{t.artist_name}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  return (
    <div className="relative bg-background lg:rounded-xl lg:border lg:border-border lg:bg-card lg:shadow-sm">
      <RadioWelcomeSheet
        onStartListening={() => {}}
        onCreateStation={() => navigate("/radio/stations")}
      />
      {/* Header */}
      <div className="sticky top-0 z-20 border-b border-border/70 bg-background/95 px-3 pb-3 pt-3 backdrop-blur lg:static lg:bg-card lg:px-3 lg:pt-4">
        <div className="mb-3 grid min-h-11 grid-cols-[44px_1fr_auto] items-center gap-2">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-muted lg:hidden"
            aria-label="Back"
          >
            <ChevronDown className="h-5 w-5 text-foreground" />
          </button>
          <div className="flex min-w-0 items-center justify-center lg:justify-start">
            <YajRadioWordmark size="md" className="leading-none" />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={openSearch}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-muted"
              aria-label="Search radio"
            >
              <Search className="h-4 w-4 text-foreground" />
            </button>
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-primary">
              RADIO
            </span>
          </div>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => navigate("/my-songs?upload=1")}
            className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-sm transition active:scale-[0.98]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#A855F7] via-[#EC4899] to-[#14B8A6] text-white">
              <Upload className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-black text-foreground">Add Song</span>
              <span className="block text-[10px] text-muted-foreground">Upload & put on Radio</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/library")}
            className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-sm transition active:scale-[0.98]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-primary">
              <Library className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-black text-foreground">My Library</span>
              <span className="block text-[10px] text-muted-foreground">Playlists & saves</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/radio/stations")}
            className="col-span-2 flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-3 py-3 text-left shadow-sm transition active:scale-[0.98]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <RadioTower className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-black text-foreground">Radio Stations</span>
              <span className="block text-[10px] text-muted-foreground">Music, audio podcasts and creator stations</span>
            </span>
            <span className="rounded-full bg-primary/10 px-2 py-1 text-[9px] font-black text-primary">STATIONS</span>
          </button>
        </div>

      </div>

      {/* Main YAJ Radio keeps the full interactive player:
          seek, previous/next, shuffle, search, comments and playlist-style playback. */}
      <div className="grid gap-5 px-4 pb-28 pt-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(320px,0.95fr)] lg:items-start lg:px-5 lg:pb-10">
        <div className="min-w-0">
          {coverBlock}
        </div>
        <div className="min-w-0">
          {controlsBlock}
        </div>
      </div>

      <RadioShareSheet open={shareOpen} onOpenChange={setShareOpen} track={track} />
      <RadioMoreSheet
        open={moreOpen}
        onOpenChange={setMoreOpen}
        track={track}
        isLiked={liked}
        onToggleLike={() => activeLikes.toggleLike(track.id)}
        onViewComments={() => setCommentsOpen(true)}
      />

      <Sheet open={commentsOpen} onOpenChange={setCommentsOpen}>
        <SheetContent side="bottom" className="flex h-[70vh] flex-col rounded-t-2xl border-border bg-card">
          <div className="mb-4 flex items-center justify-between">
            <button type="button" onClick={() => setCommentsOpen(false)}>
              <ChevronDown className="h-5 w-5 text-muted-foreground" />
            </button>
            <h3 className="text-sm font-bold text-foreground">Comments</h3>
            <div className="w-5" />
          </div>

          <div className="mb-4 flex items-center gap-3 border-b border-border pb-4">
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg">
              <img src={track.cover_url} alt="" className="h-full w-full object-cover" />
            </div>
            <div>
              <p className="text-sm font-bold text-foreground">{track.title}</p>
              <p className="text-xs text-primary">{track.artist_name}</p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {commentsLoading ? (
              <div className="flex h-full items-center justify-center">
                <p className="text-sm text-muted-foreground">Loading comments…</p>
              </div>
            ) : trackComments.length === 0 ? (
              <div className="flex h-full items-center justify-center">
                <p className="text-sm text-muted-foreground">No comments yet. Be the first!</p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {trackComments.map((c) => (
                  <div key={c.id} className="flex gap-2">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary">
                      <span className="text-[10px] font-bold text-foreground">{c.author[0]}</span>
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-foreground">{c.author}</span>
                        <span className="text-[9px] text-muted-foreground">at {formatTime(c.timestamp)}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-foreground/80">{c.text}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-border pt-3">
            <input
              ref={commentInputRef}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handlePostComment()}
              placeholder={`Comment at ${formatTime(currentTime)}...`}
              className="flex-1 rounded-full bg-secondary px-4 py-2.5 text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              onClick={() => void handlePostComment()}
              disabled={!commentText.trim()}
              className="flex h-9 w-9 items-center justify-center rounded-full gradient-primary disabled:opacity-40"
            >
              <Send className="h-4 w-4 text-primary-foreground" />
            </button>
          </div>
        </SheetContent>
      </Sheet>

      <BoostAdOverlay songPlayCount={songPlayCount} onAdComplete={resetSongPlayCount} interval={3} />
    </div>
  );
};

export default RadioPage;
