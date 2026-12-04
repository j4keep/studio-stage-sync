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
// A restrained editorial palette with original instrument silhouettes.
const GENRE_ART: Record<string, { color: string; kind: string; subtitle: string }> = {
  All: { color: "#397E79", kind: "record", subtitle: "Explore the catalog" },
  Country: { color: "#9D7953", kind: "guitar", subtitle: "Country sounds" },
  "R&B & Soul": { color: "#79596C", kind: "mic", subtitle: "Rhythm and soul" },
  Gospel: { color: "#A38A56", kind: "mic", subtitle: "Faith and inspiration" },
  "Future Pop": { color: "#A16C83", kind: "record", subtitle: "Modern melodies" },
  "Hip Hop/Rap": { color: "#57647B", kind: "headphones", subtitle: "Beats and bars" },
  Rock: { color: "#985B50", kind: "guitar", subtitle: "Guitars and energy" },
  Jazz: { color: "#537C96", kind: "sax", subtitle: "Improvisation and groove" },
  Electronic: { color: "#567F86", kind: "synth", subtitle: "Electronic sounds" },
  Classical: { color: "#8C8172", kind: "piano", subtitle: "Timeless compositions" },
  Haitian: { color: "#526C91", kind: "drum", subtitle: "Sounds of Haiti" },
  Afrobeat: { color: "#9A7047", kind: "drum", subtitle: "Rhythm and movement" },
  "Latin Music": { color: "#A56850", kind: "guitar", subtitle: "Latin rhythms" },
  Reggae: { color: "#748259", kind: "record", subtitle: "Island rhythms" },
};
function GenreIllustration({ kind }: { kind: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 120 120" fill="none" className="h-full w-full" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      {kind === "record" ? <g transform="rotate(-14 60 60)"><circle cx="60" cy="60" r="48" fill="currentColor" opacity=".15" stroke="none"/><circle cx="60" cy="60" r="43" strokeWidth="1.4"/><circle cx="60" cy="60" r="36" opacity=".5"/><circle cx="60" cy="60" r="29" opacity=".5"/><circle cx="60" cy="60" r="20" strokeWidth="1.5"/><circle cx="60" cy="60" r="4" fill="currentColor"/><path d="M25 42a40 40 0 0 1 33-22M70 98a39 39 0 0 0 29-28" strokeWidth="3" opacity=".45"/></g>
      : kind === "guitar" ? <g transform="rotate(33 60 60)"><path d="M48 56c-8-10-24-5-25 8-1 8 5 11 2 17-10 15 1 30 20 30s30-15 20-30c-3-6 3-9 2-17-1-13-17-18-25-8" fill="currentColor" fillOpacity=".12" strokeWidth="2"/><rect x="40" y="15" width="10" height="57" rx="2" strokeWidth="2"/><rect x="36" y="5" width="18" height="17" rx="4" strokeWidth="2"/><circle cx="45" cy="77" r="10" strokeWidth="2"/><path d="M35 94h20M42 18v76m6-76v76M39 31h12m-12 8h12m-12 8h12" strokeWidth="1.2"/></g>
      : kind === "mic" ? <g transform="rotate(30 60 60)"><rect x="43" y="9" width="34" height="57" rx="17" fill="currentColor" fillOpacity=".12" strokeWidth="2"/><path d="M49 23h22m-24 7h26m-26 7h26m-26 7h26m-24 7h22M37 49v7a23 23 0 0 0 46 0v-7M60 79v29m-17 0h34" strokeWidth="2"/></g>
      : kind === "headphones" ? <g><path d="M18 70V52a42 42 0 0 1 84 0v18M27 65V52a33 33 0 0 1 66 0v13" strokeWidth="3"/><rect x="13" y="59" width="22" height="41" rx="10" fill="currentColor" fillOpacity=".15" strokeWidth="2"/><rect x="85" y="59" width="22" height="41" rx="10" fill="currentColor" fillOpacity=".15" strokeWidth="2"/><path d="M23 66v26m74-26v26" strokeWidth="2"/></g>
      : kind === "sax" ? <g transform="rotate(13 60 60)"><path d="M83 13H68q-9 0-9 10v65q0 16-16 16T27 88V70" strokeWidth="12" opacity=".18"/><path d="M83 13H68q-9 0-9 10v65q0 16-16 16T27 88V70" strokeWidth="2.5"/><path d="M17 60h21l-5 15H22z" fill="currentColor" fillOpacity=".14" strokeWidth="2"/><path d="M54 34h10m-10 12h10m-10 12h10m-10 12h10M83 9v8" strokeWidth="2.5"/></g>
      : kind === "drum" ? <g><path d="M20 42 35 107h50l15-65" fill="currentColor" fillOpacity=".13" strokeWidth="2"/><ellipse cx="60" cy="42" rx="40" ry="14" strokeWidth="2"/><ellipse cx="60" cy="42" rx="32" ry="9" opacity=".6"/><path d="m28 55 15 49 17-48 17 48 15-49M31 91h58M25 12l62 23M95 9 42 33" strokeWidth="2.2"/></g>
      : <g transform="rotate(-12 60 60)"><rect x="8" y="31" width="104" height="67" rx="5" fill="currentColor" fillOpacity=".1" strokeWidth="2"/><path d="M9 49h102" strokeWidth="2"/>{Array.from({length:8},(_,i)=><path key={i} d={`M${20+i*11} 50v47`} strokeWidth="1.4"/>)}{[0,1,3,4,5].map(i=><rect key={i} x={16+i*11} y="50" width="7" height="28" rx="1" fill="currentColor" stroke="none"/>)}{kind==="synth"&&<path d="M19 40h20m8 0h20m8 0h24" strokeWidth="3"/>}</g>}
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
          <div className="mb-5 flex items-end justify-between gap-3"><div><YajRadioWordmark size="md" /><h2 className="mt-3 text-xl font-bold tracking-tight">Explore genres</h2></div></div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {genreCards.map(genre => {
              const art = GENRE_ART[genre] || { ...GENRE_ART.All, subtitle: "Explore this genre" };
              return <button key={genre} type="button" onClick={() => { setBrowseGenre(genre); remember(genre, "", 1); }} className="group relative isolate flex min-h-[124px] flex-col justify-between overflow-hidden rounded-2xl border border-border bg-card p-3.5 text-left shadow-sm transition hover:shadow-md active:scale-[0.98] sm:min-h-[150px]">
                <span className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: art.color }} aria-hidden="true"/>
                <span className="pointer-events-none absolute -bottom-5 -right-4 h-[112px] w-[112px] opacity-[0.18] sm:h-[135px] sm:w-[135px]" style={{ color: art.color }}><GenreIllustration kind={art.kind} /></span>
                <span className="relative z-10 pr-1 text-[16px] font-bold leading-tight tracking-tight text-foreground sm:text-lg">{genre === "All" ? "All Music" : genre}</span>
                <span className="relative z-10 mt-4 flex items-end justify-between gap-1"><span className="max-w-[75%] text-[11px] leading-tight text-muted-foreground">{art.subtitle}</span><span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground"><svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 3l5 5-5 5" strokeLinecap="round" strokeLinejoin="round"/></svg></span></span>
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
