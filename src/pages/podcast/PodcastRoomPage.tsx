import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import {
  Mic, MicOff, Video, VideoOff, MonitorUp, PhoneOff, Share2, Circle, Square,
  Pause, Play, Users, MessageSquare, FolderDown, Settings as SettingsIcon,
  Download, Trash2, Edit3, Check, ArrowLeft, Wifi, AlertTriangle, RotateCcw,
  Shield, X, LayoutGrid, Captions, Image as ImageIcon, Wand2, Maximize2, Minimize2, PhoneCall,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VideoWithPoster } from "@/components/VideoPoster";
import { toast } from "@/hooks/use-toast";
import PodcastEditorPro from "./PodcastEditorPro";
import { usePodcastLiveRoom, type RoomParticipant } from "./usePodcastLiveRoom";
import { PodcastRecovery, PodcastFinals, type RecoverySessionRow } from "./podcastRecoveryStore";
import { supabase } from "@/integrations/supabase/client";
import { stageAction } from "@/lib/live-stage";
import PodcastInviteSheet, { type PodcastSecurity } from "./PodcastInviteSheet";
import { usePodcastDoorman } from "./usePodcastDoorman";
import { PodcastSessionStore, evaluateJoinGate, type ScheduledPodcastSession } from "./podcastSessionStore";
import { PodcastBackgrounds, type PodcastBg } from "./podcastBackgrounds";
import { useBackgroundReplacement } from "./useBackgroundReplacement";
import PodcastBackgroundPicker from "./PodcastBackgroundPicker";
import { getR2DownloadUrl } from "@/lib/r2-storage";

type LocalRecording = {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  mime: string;
  createdAt: number;
  durationMs: number;
  trimStart: number;
  trimEnd: number;
  recovered?: boolean;
};

type Tab = "people" | "chat" | "files" | "tools";

const LAYOUTS: { id: string; label: string; thumb: JSX.Element }[] = [
  { id: "auto",    label: "Auto grid",          thumb: <LayoutThumb kind="auto" /> },
  { id: "speaker", label: "Speaker focus",      thumb: <LayoutThumb kind="speaker" /> },
  { id: "split",   label: "Side-by-side",       thumb: <LayoutThumb kind="split" /> },
  { id: "3up",     label: "3-up row",           thumb: <LayoutThumb kind="3up" /> },
  { id: "pip",     label: "Picture-in-picture", thumb: <LayoutThumb kind="pip" /> },
  { id: "screen",  label: "Screen-share",       thumb: <LayoutThumb kind="screen" /> },
];

function LayoutThumb({ kind }: { kind: "auto" | "speaker" | "split" | "3up" | "pip" | "screen" }) {
  const box = "fill-zinc-700 stroke-zinc-500";
  return (
    <svg viewBox="0 0 64 36" className="w-full h-full">
      <rect x="0" y="0" width="64" height="36" rx="3" className="fill-zinc-900 stroke-zinc-700" />
      {kind === "auto" && <>
        <rect x="3"  y="3"  width="28" height="14" rx="1.5" className={box} />
        <rect x="33" y="3"  width="28" height="14" rx="1.5" className={box} />
        <rect x="3"  y="19" width="28" height="14" rx="1.5" className={box} />
        <rect x="33" y="19" width="28" height="14" rx="1.5" className={box} />
      </>}
      {kind === "speaker" && <>
        <rect x="3" y="3" width="58" height="22" rx="1.5" className={box} />
        <rect x="3"  y="27" width="13" height="6" rx="1" className={box} />
        <rect x="18" y="27" width="13" height="6" rx="1" className={box} />
        <rect x="33" y="27" width="13" height="6" rx="1" className={box} />
        <rect x="48" y="27" width="13" height="6" rx="1" className={box} />
      </>}
      {kind === "split" && <>
        <rect x="3"  y="3" width="28" height="30" rx="1.5" className={box} />
        <rect x="33" y="3" width="28" height="30" rx="1.5" className={box} />
      </>}
      {kind === "3up" && <>
        <rect x="3"  y="10" width="18" height="16" rx="1.5" className={box} />
        <rect x="23" y="10" width="18" height="16" rx="1.5" className={box} />
        <rect x="43" y="10" width="18" height="16" rx="1.5" className={box} />
      </>}
      {kind === "pip" && <>
        <rect x="3" y="3" width="58" height="30" rx="1.5" className={box} />
        <rect x="44" y="22" width="15" height="9" rx="1" className="fill-primary/60 stroke-primary" />
      </>}
      {kind === "screen" && <>
        <rect x="3" y="3" width="44" height="30" rx="1.5" className={box} />
        <rect x="49" y="3"  width="12" height="9"  rx="1" className={box} />
        <rect x="49" y="14" width="12" height="9"  rx="1" className={box} />
        <rect x="49" y="25" width="12" height="8"  rx="1" className={box} />
      </>}
    </svg>
  );
}

// Legacy gradient list removed — real virtual backgrounds live in podcastBackgrounds.ts.

type CaptionStyle = "clean" | "bold" | "subtitle" | "karaoke";

const pickMime = () => {
  const opts = [
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm",
    "video/mp4",
  ];
  for (const m of opts) if ((window as any).MediaRecorder?.isTypeSupported?.(m)) return m;
  return "video/webm";
};

const fmtTime = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
};

const safeName = (s: string) => s.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 32) || "guest";
const stampStr = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

/** Build a composite MediaStream that mixes every participant's video into a tiled
 *  canvas and every audio track into a single WebAudio mixdown. The returned
 *  object includes a stop() to release rAF/AudioContext/video elements. */
function buildCompositeStream(getParticipants: () => RoomParticipant[]): {
  stream: MediaStream;
  stop: () => void;
} {
  const W = 1920, H = 1080;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const videoEls = new Map<string, HTMLVideoElement>();
  const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
  const dest = audioCtx.createMediaStreamDestination();
  const audioNodes = new Map<string, MediaStreamAudioSourceNode>();

  const ensureVideoEl = (id: string, track: MediaStreamTrack) => {
    let v = videoEls.get(id);
    if (!v) {
      v = document.createElement("video");
      v.muted = true;
      v.autoplay = true;
      (v as any).playsInline = true;
      videoEls.set(id, v);
    }
    const cur = v.srcObject as MediaStream | null;
    const curId = cur?.getVideoTracks()[0]?.id;
    if (curId !== track.id) {
      v.srcObject = new MediaStream([track]);
      v.play().catch(() => {});
    }
    return v;
  };

  const ensureAudio = (id: string, track: MediaStreamTrack) => {
    if (audioNodes.has(id)) return;
    try {
      const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
      src.connect(dest);
      audioNodes.set(id, src);
    } catch {}
  };

  let raf = 0;
  const draw = () => {
    const ps = getParticipants();
    ctx.fillStyle = "#09090b";
    ctx.fillRect(0, 0, W, H);

    // hook up audio for any new participants
    ps.forEach((p) => { if (p.audioTrack) ensureAudio(p.id, p.audioTrack); });

    const n = Math.max(1, ps.length);
    const cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const cellW = Math.floor(W / cols);
    const cellH = Math.floor(H / rows);

    ps.forEach((p, i) => {
      const cx = (i % cols) * cellW;
      const cy = Math.floor(i / cols) * cellH;
      ctx.save();
      ctx.fillStyle = "#18181b";
      ctx.fillRect(cx + 4, cy + 4, cellW - 8, cellH - 8);

      if (p.videoTrack && p.camOn) {
        const v = ensureVideoEl(p.id, p.videoTrack);
        if (v.readyState >= 2 && v.videoWidth) {
          // COVER fit — fills the tile exactly like the host sees on-screen
          // (matches CSS `object-cover` in <ParticipantTile/>). Crops the
          // shorter axis so guests fill the cell consistently across devices.
          const tileW = cellW - 8, tileH = cellH - 8;
          const vr = v.videoWidth / v.videoHeight;
          const cr = tileW / tileH;
          let sx = 0, sy = 0, sw = v.videoWidth, sh = v.videoHeight;
          if (vr > cr) {
            // video wider than tile -> crop horizontal
            sw = v.videoHeight * cr;
            sx = (v.videoWidth - sw) / 2;
          } else {
            sh = v.videoWidth / cr;
            sy = (v.videoHeight - sh) / 2;
          }
          ctx.drawImage(v, sx, sy, sw, sh, cx + 4, cy + 4, tileW, tileH);
        }
      } else {
        // avatar bubble
        ctx.fillStyle = "#a855f7";
        const r = Math.min(cellW, cellH) * 0.18;
        ctx.beginPath();
        ctx.arc(cx + cellW / 2, cy + cellH / 2, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = `${Math.round(r)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText((p.name[0] || "?").toUpperCase(), cx + cellW / 2, cy + cellH / 2);
      }

      // name strip
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(cx + 4, cy + cellH - 28, cellW - 8, 22);
      ctx.fillStyle = "#fff";
      ctx.font = "14px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(`${p.name}${p.isHost ? " · host" : ""}`, cx + 12, cy + cellH - 17);
      ctx.restore();
    });

    raf = requestAnimationFrame(draw);
  };
  draw();

  const videoStream = (canvas as any).captureStream?.(30) as MediaStream;
  const videoTrack = videoStream.getVideoTracks()[0];
  const audioTrack = dest.stream.getAudioTracks()[0];
  const stream = new MediaStream(audioTrack ? [videoTrack, audioTrack] : [videoTrack]);

  return {
    stream,
    stop: () => {
      cancelAnimationFrame(raf);
      videoEls.forEach((v) => { try { (v.srcObject as MediaStream)?.getTracks().forEach(() => {}); v.srcObject = null; } catch {} });
      videoEls.clear();
      audioNodes.forEach((n) => { try { n.disconnect(); } catch {} });
      audioNodes.clear();
      try { audioCtx.close(); } catch {}
      try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    },
  };
}

const PodcastRoomPage = () => {
  const { sessionId = "session" } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isAudience = searchParams.get("audience") === "1";
  const isGuest = searchParams.get("guest") === "1";
  const isCallIn = searchParams.get("callin") === "1";
  const isAcceptedCallIn = isCallIn && searchParams.get("accepted") === "1";
  const isHost = !isGuest && !isAudience;
  const linkPassword = searchParams.get("k") || "";
  const radioStationId = searchParams.get("station");
  const fromRadio = searchParams.get("source") === "radio" || Boolean(radioStationId);
  const radioAudioMode = fromRadio && searchParams.get("radioaudio") === "1";
  const initialCallInsEnabled = searchParams.get("callins") === "1";
  const [callInsEnabled, setCallInsEnabled] = useState(initialCallInsEnabled);
  const returnToSource = () => {
    if (fromRadio) {
      navigate("/radio/stations");
      return;
    }
    navigate("/podcast/live");
  };

  // Resolve display name from auth (fallback to "Guest")
  const [displayName, setDisplayName] = useState<string>("Guest");
  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getUser();
      const u = data?.user;
      if (u) {
        const n = (u.user_metadata as any)?.display_name
          || (u.user_metadata as any)?.full_name
          || u.email?.split("@")[0]
          || "Guest";
        setDisplayName(n);
      }
    })();
  }, []);

  const [tab, setTab] = useState<Tab>("people");
  const [permError, setPermError] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(() => searchParams.get("invite") === "1");
  const [viewerFullscreen, setViewerFullscreen] = useState(false);
  const [listenerCount, setListenerCount] = useState(0);
  const [activeScreenReqId, setActiveScreenReqId] = useState<string | null>(null);
  const [callBoardMinimized, setCallBoardMinimized] = useState(false);
  const [callBoardPos, setCallBoardPos] = useState(() => ({
    x: typeof window === "undefined" ? 16 : Math.max(12, window.innerWidth - 372),
    y: 76,
  }));
  const callBoardRef = useRef<HTMLDivElement>(null);
  const callBoardDragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const roomShellRef = useRef<HTMLDivElement>(null);
  const endingBroadcastRef = useRef(false);
  const presenceKeyRef = useRef<string>(crypto.randomUUID());
  // A radio viewer needs a device/session identity that is different from the host.
  // This also allows the station owner to test Tune In from a second phone while
  // staying logged into the same YAJ account without LiveKit replacing the host.
  const radioViewerIdentityRef = useRef<string>(`yaj-radio-viewer-${crypto.randomUUID()}`);

  // Scheduled session metadata (if any)
  const [scheduled, setScheduled] = useState<ScheduledPodcastSession | undefined>(() => PodcastSessionStore.get(sessionId));
  const [gateTick, setGateTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      setScheduled(PodcastSessionStore.get(sessionId));
      setGateTick((x) => x + 1);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [sessionId]);
  const joinGate = useMemo(() => evaluateJoinGate(scheduled), [scheduled, gateTick]);

  // Host: mark this session live when they enter (unless ended/cancelled).
  useEffect(() => {
    if (!isHost || !scheduled) return;
    if (scheduled.status === "upcoming" || scheduled.status === "live") {
      PodcastSessionStore.markLive(scheduled.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, scheduled?.id]);

  useEffect(() => {
    if (!isHost || !radioStationId) return;
    const title = scheduled?.title || "Live Broadcast";
    void (supabase as any)
      .from("radio_stations")
      .update({
        is_live: true,
        live_title: title,
        live_started_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        live_session_id: sessionId,
      })
      .eq("id", radioStationId);
    void (supabase as any)
      .from("radio_station_shows")
      .update({ status: "live", live_session_id: sessionId })
      .eq("station_id", radioStationId)
      .eq("status", "scheduled")
      .lte("scheduled_at", new Date(Date.now() + 15 * 60_000).toISOString());
  }, [isHost, radioStationId, sessionId, scheduled?.title]);

  useEffect(() => {
    if (!isHost || !radioStationId) return;

    const heartbeat = () => {
      if (endingBroadcastRef.current) return;
      void (supabase as any)
        .from("radio_stations")
        .update({
          is_live: true,
          live_session_id: sessionId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", radioStationId);
    };

    heartbeat();
    const timer = window.setInterval(heartbeat, 6_000);
    return () => window.clearInterval(timer);
  }, [isHost, radioStationId, sessionId]);

  useEffect(() => {
    if (!isHost || !radioStationId) return;

    const clearLiveState = () => {
      void (supabase as any)
        .from("radio_stations")
        .update({
          is_live: false,
          live_title: null,
          live_started_at: null,
          live_session_id: null,
        })
        .eq("id", radioStationId)
        .eq("live_session_id", sessionId);

      void (supabase as any)
        .from("radio_station_shows")
        .update({ status: "ended" })
        .eq("station_id", radioStationId)
        .eq("live_session_id", sessionId);
    };

    // Normal in-app navigation is handled by cleanup. pagehide covers Safari
    // tab closes/background page destruction; presence is the public fallback.
    const handlePageHide = () => clearLiveState();
    const handleBeforeUnload = () => clearLiveState();
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      clearLiveState();
    };
  }, [isHost, radioStationId, sessionId]);

  // Layout / captions / background sheet state (local to this device, per session)
  const [layoutSheetOpen, setLayoutSheetOpen] = useState(false);
  const [activeLayout, setActiveLayout] = useState<string>(() => {
    try { return localStorage.getItem(`pod-layout:${sessionId}`) || "auto"; } catch { return "auto"; }
  });
  const [captionsOn, setCaptionsOn] = useState<boolean>(() => {
    try { return localStorage.getItem(`pod-cc:${sessionId}`) === "1"; } catch { return false; }
  });
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>(() => {
    try { return (localStorage.getItem(`pod-cc-style:${sessionId}`) as CaptionStyle) || "clean"; } catch { return "clean"; }
  });
  const [bg, setBg] = useState<PodcastBg>(() => PodcastBackgrounds.getSelection(sessionId));
  useEffect(() => { try { localStorage.setItem(`pod-layout:${sessionId}`, activeLayout); } catch {} }, [sessionId, activeLayout]);
  useEffect(() => { try { localStorage.setItem(`pod-cc:${sessionId}`, captionsOn ? "1" : "0"); } catch {} }, [sessionId, captionsOn]);
  useEffect(() => { try { localStorage.setItem(`pod-cc-style:${sessionId}`, captionStyle); } catch {} }, [sessionId, captionStyle]);
  useEffect(() => { PodcastBackgrounds.setSelection(sessionId, bg); }, [sessionId, bg]);

  // Live captions via Web Speech API (best-effort, where supported)
  const [liveCaption, setLiveCaption] = useState<string>("");
  useEffect(() => {
    if (!captionsOn) { setLiveCaption(""); return; }
    const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { setLiveCaption("(Live captions not supported in this browser)"); return; }
    let rec: any;
    try {
      rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = navigator.language || "en-US";
      rec.onresult = (e: any) => {
        let s = "";
        for (let i = e.resultIndex; i < e.results.length; i++) s += e.results[i][0].transcript;
        setLiveCaption(s.slice(-200));
      };
      rec.onerror = () => {};
      rec.onend = () => { try { if (captionsOn) rec.start(); } catch {} };
      rec.start();
    } catch {}
    return () => { try { rec?.stop(); } catch {} };
  }, [captionsOn]);

  // Host-controlled session security (persisted per session, host's device)
  const SEC_KEY = `yaj-podcast-security:${sessionId}`;
  const [security, setSecurity] = useState<PodcastSecurity>(() => {
    if (!isHost) return { visibility: "public", password: "" };
    try {
      const raw = localStorage.getItem(SEC_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { visibility: "public", password: "" };
  });
  useEffect(() => {
    if (isHost) {
      try { localStorage.setItem(SEC_KEY, JSON.stringify(security)); } catch {}
    }
  }, [isHost, SEC_KEY, security]);

  // Doorman: realtime waiting-room gate (does not touch LiveKit/recording).
  const effectiveSecurity: PodcastSecurity = isHost && fromRadio
    ? { ...security, admission: "approval" }
    : security;

  const doorman = usePodcastDoorman({
    sessionId,
    isHost,
    displayName,
    security: isHost ? effectiveSecurity : undefined,
  });

  // Guest auto-request when policy known
  const [pwdPrompt, setPwdPrompt] = useState("");
  useEffect(() => {
    if (isHost || isAudience || isAcceptedCallIn) return;
    if (doorman.status !== "idle") return;
    // Don't request join until the scheduled window is open
    if (joinGate.kind !== "open" && joinGate.kind !== "live" && joinGate.kind !== "unscheduled") return;
    if (doorman.policy.requiresPassword) {
      if (linkPassword) {
        doorman.requestJoin(linkPassword, isCallIn ? "call-in" : "guest");
      }
      // else: waiting room UI will collect password
    } else {
      doorman.requestJoin(undefined, isCallIn ? "call-in" : "guest");
    }
  }, [isHost, doorman, linkPassword, joinGate.kind]);

  // LiveKit room — only enabled after doorman accepts.
  const room = usePodcastLiveRoom({
    roomName: sessionId,
    identity: fromRadio && !isHost ? radioViewerIdentityRef.current : undefined,
    displayName: isAudience && fromRadio ? `__YAJ_HOLD__:${doorman.requestId}:${displayName}` : displayName,
    enabled: isAudience || isAcceptedCallIn || doorman.status === "accepted",
    publish: !(isAudience || isAcceptedCallIn),
    audioOnly: radioAudioMode,
    canPublish: fromRadio ? true : !isAudience,
    maxParticipants: isAudience ? 24 : 12,
    // The server records this account as the room's host before it joins; guests and listeners register nothing.
    beforeConnect: isHost ? async () => {
      // A session scheduled on this device is recorded as this account's room before it is opened.
      if (scheduled) await stageAction("register", sessionId);
      return stageAction("open", sessionId);
    } : undefined,
  });

  useEffect(() => {
    if (!isAcceptedCallIn || room.connState !== "connected") return;
    void room.startAudioOnlyPublishing().catch((error: any) => {
      toast({
        title: "Could not open caller audio",
        description: error?.message || "Microphone access is required for call-ins.",
        variant: "destructive",
      });
    });
    return () => {
      void room.stopAudioOnlyPublishing();
    };
  }, [isAcceptedCallIn, room.connState, room.startAudioOnlyPublishing, room.stopAudioOnlyPublishing]);

  useEffect(() => {
    if (!fromRadio || !radioStationId) return;

    const channel = (supabase as any).channel("yaj-radio-live-presence", {
      config: { presence: { key: presenceKeyRef.current } },
    });

    const sync = () => {
      const state = channel.presenceState() as Record<string, any[]>;
      const metas = Object.values(state).flat();
      const listeners = metas.filter(
        (meta: any) => meta?.sessionId === sessionId && meta?.role === "audience",
      ).length;
      setListenerCount(listeners);

      if (!isHost) {
        const hostMeta = metas.find(
          (meta: any) => meta?.sessionId === sessionId && meta?.role === "host",
        );
        if (hostMeta && typeof hostMeta.callInsEnabled === "boolean") {
          setCallInsEnabled(Boolean(hostMeta.callInsEnabled));
        }
      }
    };

    channel.on("presence", { event: "sync" }, sync);
    channel.on("presence", { event: "join" }, sync);
    channel.on("presence", { event: "leave" }, sync);

    channel.subscribe(async (status: string) => {
      if (status !== "SUBSCRIBED") return;
      await channel.track({
        sessionId,
        stationId: radioStationId,
        role: isHost ? "host" : isAudience ? "audience" : "guest",
        name: displayName,
        callInsEnabled: isHost ? callInsEnabled : undefined,
        joinedAt: new Date().toISOString(),
      });
      sync();
    });

    return () => {
      try { void channel.untrack(); } catch {}
      void (supabase as any).removeChannel(channel);
    };
  }, [fromRadio, radioStationId, sessionId, isHost, isAudience, displayName, callInsEnabled]);

  const stageParticipants = useMemo(
    () =>
      room.participants
        .filter((participant) => !participant.name.startsWith("__YAJ_HOLD__:"))
        .filter((participant) => participant.camOn || participant.micOn || !!participant.videoTrack || !!participant.audioTrack)
        .slice(0, 4),
    [room.participants],
  );

  useEffect(() => {
    if (room.connState === "error") setPermError(room.error || "Could not join podcast room");
    else setPermError(null);
  }, [room.connState, room.error]);

  // recording (host only, composite stream of every participant)
  const recorderRef = useRef<MediaRecorder | null>(null);
  const handleRef = useRef<Awaited<ReturnType<typeof PodcastRecovery.create>> | null>(null);
  const compositeRef = useRef<ReturnType<typeof buildCompositeStream> | null>(null);
  const chunkIndexRef = useRef(0);
  const startedAtRef = useRef<number>(0);
  const pausedAccumRef = useRef<number>(0);
  const pausedAtRef = useRef<number>(0);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [recordings, setRecordings] = useState<LocalRecording[]>([]);
  const [editing, setEditing] = useState<LocalRecording | null>(null);

  // Live ref to participants so the rAF draw loop always has the current set.
  const participantsRef = useRef<RoomParticipant[]>([]);
  const processedLocalVideoTrackRef = useRef<MediaStreamTrack | null>(null);
  useEffect(() => {
    participantsRef.current = stageParticipants.map((participant) =>
      participant.isLocal && processedLocalVideoTrackRef.current
        ? { ...participant, videoTrack: processedLocalVideoTrackRef.current }
        : participant,
    );
  }, [stageParticipants]);

  // chat (in-memory; realtime sync is Phase 2B)
  const [chat, setChat] = useState<{ id: string; from: string; text: string; ts: number }[]>([]);
  const [chatInput, setChatInput] = useState("");

  // recovery prompt
  const [recoverList, setRecoverList] = useState<RecoverySessionRow[]>([]);
  useEffect(() => {
    PodcastRecovery.listUnfinished().then((rows) => setRecoverList(rows.filter((r) => r.sessionId === sessionId)));
  }, [sessionId]);

  /* ---------------- Timer ---------------- */
  useEffect(() => {
    if (!isRecording) return;
    const id = setInterval(() => {
      if (isPaused) return;
      setElapsed(Date.now() - startedAtRef.current - pausedAccumRef.current);
    }, 250);
    return () => clearInterval(id);
  }, [isRecording, isPaused]);

  /* ---------------- Save final to project (IDB) ---------------- */
  const saveFinalToProject = useCallback(async (item: LocalRecording) => {
    const title = scheduled?.title || `Podcast Session ${new Date(item.createdAt).toLocaleDateString()}`;
    try {
      await PodcastFinals.save({
        id: item.id,
        sessionId,
        title,
        name: item.name,
        mime: item.mime,
        ext: item.name.split(".").pop() || "webm",
        blob: item.blob,
        createdAt: item.createdAt,
        durationMs: item.durationMs,
        hostName: displayName,
      });
    } catch (e) {
      console.error("Failed to save final podcast recording", e);
    }
  }, [scheduled, sessionId, displayName]);

  /* ---------------- Recording (HOST ONLY) ---------------- */
  const startRecording = async () => {
    if (!isHost) {
      toast({ title: "Only the host can record", description: "The host records the full session for everyone." });
      return;
    }
    if (room.connState !== "connected") {
      toast({ title: "Not connected yet", description: "Wait until you're connected to the room." });
      return;
    }
    try {
      const mime = pickMime();
      const ext = mime.includes("mp4") ? "mp4" : "webm";
      const handle = await PodcastRecovery.create({
        sessionId, participantName: displayName, mime, ext,
      });
      handleRef.current = handle;
      chunkIndexRef.current = 0;

      // Build composite (tiled video + mixed audio of every participant).
      const composite = buildCompositeStream(() => participantsRef.current);
      compositeRef.current = composite;

      const rec = new MediaRecorder(composite.stream, { mimeType: mime, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 });
      rec.ondataavailable = async (e) => {
        if (!e.data?.size) return;
        try { await handle.appendChunk(e.data, chunkIndexRef.current++); }
        catch (err) { console.error("idb chunk save failed", err); }
      };
      rec.onerror = () => toast({ title: "Recording failed" });
      rec.onstop = async () => {
        try {
          const assembled = await PodcastRecovery.assembleBlob(handle.dbId);
          compositeRef.current?.stop();
          compositeRef.current = null;
          if (!assembled || !assembled.blob.size) {
            toast({ title: "No recording captured" });
            await handle.discard();
            return;
          }
          const dur = Date.now() - startedAtRef.current - pausedAccumRef.current;
          const url = URL.createObjectURL(assembled.blob);
          const showTitle = scheduled?.title?.trim() || "Podcast";
          const name = `${safeName(showTitle)}-${stampStr()}.${ext}`;
          const item: LocalRecording = {
            id: `pf-${handle.dbId}-${Date.now()}`,
            name, blob: assembled.blob, url, mime,
            createdAt: Date.now(), durationMs: dur,
            trimStart: 0, trimEnd: dur,
          };
          setRecordings((rs) => [item, ...rs]);
          setTab("files");
          await handle.finalize();
          await saveFinalToProject(item);
          toast({ title: "Saved to Project", description: name });
        } catch (err: any) {
          toast({ title: "Save failed", description: err?.message });
        }
      };

      startedAtRef.current = Date.now();
      pausedAccumRef.current = 0;
      rec.start(1_000);
      recorderRef.current = rec;
      setIsRecording(true);
      setIsPaused(false);
      setElapsed(0);
      toast({ title: "Recording started", description: "Capturing the live stage exactly as shown, including your selected background." });
    } catch (e: any) {
      compositeRef.current?.stop();
      compositeRef.current = null;
      toast({ title: "Could not start recording", description: e?.message });
    }
  };

  const stopRecording = () => {
    const r = recorderRef.current;
    if (!r) return;
    if (r.state !== "inactive") r.stop();
    setIsRecording(false);
    setIsPaused(false);
    recorderRef.current = null;
  };

  const togglePause = () => {
    const r = recorderRef.current;
    if (!r) return;
    if (r.state === "recording") {
      r.pause();
      pausedAtRef.current = Date.now();
      setIsPaused(true);
    } else if (r.state === "paused") {
      pausedAccumRef.current += Date.now() - pausedAtRef.current;
      r.resume();
      setIsPaused(false);
    }
  };

  /* ---------------- Recovery ---------------- */
  const recoverOne = async (row: RecoverySessionRow) => {
    const res = await PodcastRecovery.assembleBlob(row.id);
    if (!res || !res.blob.size) {
      toast({ title: "Nothing to recover" });
      await PodcastRecovery.discard(row.id);
      setRecoverList((l) => l.filter((x) => x.id !== row.id));
      return;
    }
    const url = URL.createObjectURL(res.blob);
    const name = `yaj-podcast-${safeName(row.sessionId)}-${safeName(row.participantName)}-recovered-${stampStr()}.${row.ext}`;
    const dur = Math.max(0, row.lastUpdated - row.startedAt);
    setRecordings((rs) => [{
      id: `rec-${row.id}`,
      name, blob: res.blob, url, mime: row.mime,
      createdAt: Date.now(), durationMs: dur, trimStart: 0, trimEnd: dur, recovered: true,
    }, ...rs]);
    await PodcastRecovery.discard(row.id);
    setRecoverList((l) => l.filter((x) => x.id !== row.id));
    setTab("files");
    toast({ title: "Recording recovered", description: name });
  };
  const discardRecover = async (row: RecoverySessionRow) => {
    await PodcastRecovery.discard(row.id);
    setRecoverList((l) => l.filter((x) => x.id !== row.id));
  };

  /* ---------------- Controls ---------------- */
  const me = room.local;
  const toggleMic = () => room.setMic(!(me?.micOn ?? false));
  const toggleCam = () => room.setCam(!(me?.camOn ?? false));
  const [screenOn, setScreenOn] = useState(false);
  const toggleScreen = async () => {
    try { await room.setScreen(!screenOn); setScreenOn(!screenOn); }
    catch (e: any) { toast({ title: "Screen share failed", description: e?.message }); }
  };

  const leave = async () => {
    if (isRecording) stopRecording();
    if (isHost) {
      const isScheduled = scheduled && scheduled.status !== "cancelled";
      const msg = fromRadio
        ? "End this live radio broadcast for everyone?"
        : isScheduled
          ? "End the podcast session for everyone? This will disconnect all guests."
          : "End the podcast for everyone? This will disconnect all guests.";
      if (confirm(msg)) {
        endingBroadcastRef.current = true;
        if (isScheduled) PodcastSessionStore.markEnded(scheduled!.id);
        try { doorman.endSession(fromRadio ? "Host ended the broadcast" : "Host ended the session"); } catch {}

        if (radioStationId) {
          const [stationResult, showResult] = await Promise.all([
            (supabase as any)
              .from("radio_stations")
              .update({
                is_live: false,
                live_title: null,
                live_started_at: null,
                      live_session_id: null,
              })
              .eq("id", radioStationId)
              .eq("live_session_id", sessionId),
            (supabase as any)
              .from("radio_station_shows")
              .update({ status: "ended" })
              .eq("station_id", radioStationId)
              .eq("live_session_id", sessionId),
          ]);

          if (stationResult?.error || showResult?.error) {
            toast({
              title: "Broadcast ended locally",
              description: "YAJ is still clearing the station's live status.",
            });
          }
        }
      } else {
        return;
      }
    }
    try { room.setCam(false); } catch {}
    try { room.setMic(false); } catch {}
    room.disconnect();
    returnToSource();
  };

  // Guest: if host ended, force-disconnect cam/mic and bounce back.
  useEffect(() => {
    if (isHost) return;
    if (doorman.status !== "ended") return;
    if (isRecording) stopRecording();
    try { room.setCam(false); } catch {}
    try { room.setMic(false); } catch {}
    room.disconnect();
    toast({ title: "Session ended", description: doorman.rejectReason || "The host ended the podcast." });
    const t = window.setTimeout(() => returnToSource(), 1800);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, doorman.status]);

  // Guest: host force-mute
  useEffect(() => {
    if (isHost) return;
    if (!doorman.forceMuteTick) return;
    try { room.setMic(false); } catch {}
    toast({ title: "You were muted by the host" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doorman.forceMuteTick]);

  const requestCallIn = async () => {
    if (!radioStationId) return;
    if (stageCount >= 4) {
      toast({ title: "Open line is full", description: "There are already 4 people on the broadcast stage." });
      return;
    }
    try {
      await room.prepareAudioOnlyPublishing();
    } catch (error: any) {
      toast({
        title: "Microphone needed to call in",
        description: error?.message || "Allow microphone access, then tap Call In again.",
        variant: "destructive",
      });
      return;
    }
    doorman.requestJoin(undefined, "call-in");
    toast({
      title: "You are on hold",
      description: "Keep listening. The host can open your line to speak with you before accepting you onto the stage.",
    });
  };

  useEffect(() => {
    if (!isAudience || !fromRadio) return;
    if (doorman.screening) {
      void room.startAudioOnlyPublishing().catch((error: any) => {
        toast({
          title: "Could not open your call line",
          description: error?.message || "Check microphone permission and try again.",
          variant: "destructive",
        });
      });
    } else {
      void room.stopAudioOnlyPublishing();
    }
  }, [isAudience, fromRadio, doorman.screening, room.startAudioOnlyPublishing, room.stopAudioOnlyPublishing]);

  useEffect(() => {
    if (!isAudience || doorman.status !== "accepted" || !radioStationId) return;
    const params = new URLSearchParams({
      guest: "1",
      callin: "1",
      accepted: "1",
      station: radioStationId,
      source: "radio",
      radioaudio: "1",
      callins: callInsEnabled ? "1" : "0",
    });
    navigate(`/podcast/room/${encodeURIComponent(sessionId)}?${params.toString()}`, { replace: true });
  }, [isAudience, doorman.status, radioStationId, sessionId, navigate]);

  useEffect(() => {
    if (!isHost || !fromRadio || !callInsEnabled) return;
    const callIns = doorman.pending.filter((req) => req.requestType === "call-in");
    if (callIns.length <= 4) return;
    callIns.slice(4).forEach((req) => {
      doorman.reject(req.reqId, "All four call lines are busy. Please try again.");
    });
  }, [isHost, fromRadio, callInsEnabled, doorman.pending, doorman.reject]);

  useEffect(() => {
    if (!isAudience || doorman.status !== "rejected") return;
    void room.stopAudioOnlyPublishing();
    room.cancelPreparedPublishing();
    toast({
      title: "Call-in not accepted",
      description: doorman.rejectReason || "The host declined the call-in request. You can keep listening.",
    });
  }, [isAudience, doorman.status, doorman.rejectReason, room.stopAudioOnlyPublishing, room.cancelPreparedPublishing]);

  const openInvite = () => setInviteOpen(true);

  /* ---------------- Files actions ---------------- */
  const downloadRec = (r: LocalRecording) => {
    const a = document.createElement("a");
    a.href = r.url; a.download = r.name;
    document.body.appendChild(a); a.click(); a.remove();
  };
  const deleteRec = (r: LocalRecording) => {
    URL.revokeObjectURL(r.url);
    setRecordings((rs) => rs.filter((x) => x.id !== r.id));
    if (editing?.id === r.id) setEditing(null);
  };
  const renameRec = (r: LocalRecording) => {
    const name = prompt("New name", r.name);
    if (!name) return;
    setRecordings((rs) => rs.map((x) => (x.id === r.id ? { ...x, name } : x)));
  };
  const sendChat = () => {
    const t = chatInput.trim(); if (!t) return;
    setChat((c) => [...c, { id: `${Date.now()}`, from: displayName, text: t, ts: Date.now() }]);
    setChatInput("");
  };

  const toggleViewerFullscreen = async () => {
    const shell = roomShellRef.current;
    try {
      if (!document.fullscreenElement && shell?.requestFullscreen) {
        await shell.requestFullscreen();
        try { await (screen.orientation as any)?.lock?.("landscape"); } catch {}
        setViewerFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        try { (screen.orientation as any)?.unlock?.(); } catch {}
        setViewerFullscreen(false);
      } else {
        // iPhone fallback: theater mode fills the viewport; rotating the phone
        // naturally gives a landscape full-screen broadcast surface.
        setViewerFullscreen((value) => !value);
      }
    } catch {
      setViewerFullscreen((value) => !value);
    }
  };

  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement) setViewerFullscreen(false);
    };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const handleProcessedLocalTrack = useCallback((track: MediaStreamTrack | null) => {
    processedLocalVideoTrackRef.current = track;
    participantsRef.current = stageParticipants.map((participant) =>
      participant.isLocal && track ? { ...participant, videoTrack: track } : participant,
    );
  }, [stageParticipants]);

  const startCallBoardDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    callBoardDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: callBoardPos.x,
      originY: callBoardPos.y,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveCallBoard = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = callBoardDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = callBoardRef.current?.getBoundingClientRect();
    const width = rect?.width || 340;
    const height = callBoardMinimized ? 56 : Math.min(rect?.height || 360, window.innerHeight - 90);
    const nextX = drag.originX + event.clientX - drag.startX;
    const nextY = drag.originY + event.clientY - drag.startY;
    setCallBoardPos({
      x: Math.max(8, Math.min(nextX, Math.max(8, window.innerWidth - width - 8))),
      y: Math.max(58, Math.min(nextY, Math.max(58, window.innerHeight - height - 78))),
    });
  };

  const endCallBoardDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = callBoardDragRef.current;
    if (drag?.pointerId === event.pointerId) callBoardDragRef.current = null;
    try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch {}
  };

  /* ---------------- Render ---------------- */
  const visible = stageParticipants;
  const stageCount = visible.length;
  const activeAudioCallers = room.participants.filter(
    (participant) =>
      !participant.isLocal &&
      !participant.isHost &&
      !participant.name.startsWith("__YAJ_HOLD__:") &&
      !!participant.audioTrack &&
      !participant.videoTrack,
  );

  return (
    <div
      ref={roomShellRef}
      className={
        "min-h-screen bg-zinc-950 text-zinc-100 flex flex-col " +
        ((isAudience || isHost) && viewerFullscreen ? "fixed inset-0 z-[200] h-[100dvh] overflow-hidden" : "")
      }
    >
      {isHost && activeScreenReqId
        ? room.participants
            .filter((participant) =>
              participant.name.startsWith("__YAJ_HOLD__:") &&
              participant.name.includes(`:${activeScreenReqId}:`) &&
              !!participant.audioTrack,
            )
            .map((participant) => (
              <ScreeningAudio key={participant.id} track={participant.audioTrack!} />
            ))
        : null}
      <header className={((isAudience || isHost) && viewerFullscreen ? "hidden " : "") + "flex items-center justify-between gap-3 px-3 md:px-5 h-14 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur sticky top-0 z-30"}>
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => {
              if (isHost) leave();
              else navigate(-1);
            }}
            className="p-1.5 rounded hover:bg-zinc-800"
            title="Back"
            aria-label="Back"
          >
            <ArrowLeft className="w-4 h-4 text-zinc-300" />
          </button>
          <div className="text-sm font-semibold tracking-wider text-primary">
            YAJ <span className="text-foreground/80">{fromRadio ? "RADIO LIVE" : "PODCAST"}</span>
          </div>
          <span className="hidden md:inline text-xs text-zinc-500">Room</span>
          <code className="hidden md:inline text-xs px-2 py-1 rounded bg-zinc-900 border border-zinc-800">{sessionId}</code>
          <ConnBadge state={room.connState} count={room.participants.length} />
          {fromRadio && (
            <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-300">
              <Users className="h-3.5 w-3.5" />
              <span>{listenerCount}</span>
              <span className="hidden sm:inline">audience</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isRecording && (
            <span className="flex items-center gap-1.5 text-xs px-2 py-1 rounded-full bg-red-500/15 text-red-300 border border-red-500/30">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              REC {fmtTime(elapsed)}
            </span>
          )}
          {!isAudience && (
            <>
              {isHost && (
                <Button size="sm" variant="secondary" onClick={toggleViewerFullscreen} className="gap-1.5">
                  {viewerFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  {viewerFullscreen ? "Exit" : "Full Screen"}
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={openInvite} className="gap-1.5">
                <Share2 className="w-3.5 h-3.5" /> Invite
              </Button>
              <button
                onClick={() => navigate("/settings")}
                className="p-1.5 rounded hover:bg-zinc-800"
                title="App settings"
                aria-label="App settings"
              >
                <SettingsIcon className="w-4 h-4 text-zinc-300" />
              </button>
            </>
          )}
          {(isAudience || isAcceptedCallIn) && (
            <span className="inline-flex rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-300">
              {isAcceptedCallIn ? "Audio caller" : "Listening live"}
            </span>
          )}
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        <main className={"flex-1 min-w-0 flex flex-col gap-4 relative " + ((isAudience || isHost) && viewerFullscreen ? "p-0" : "p-3 md:p-5")}>

          {permError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-200">
              <div className="flex items-center gap-2"><AlertTriangle className="w-4 h-4" />{permError}</div>
            </div>
          )}

          {recoverList.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-sm text-amber-100">
              <div className="flex items-center gap-2 mb-2 font-medium">
                <RotateCcw className="w-4 h-4" /> Recover previous podcast recording?
              </div>
              <ul className="space-y-1.5">
                {recoverList.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate">{r.participantName} · started {new Date(r.startedAt).toLocaleString()}</span>
                    <span className="flex gap-1.5 shrink-0">
                      <Button size="sm" variant="secondary" onClick={() => recoverOne(r)}>Recover</Button>
                      <Button size="sm" variant="ghost" onClick={() => discardRecover(r)}>Discard</Button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className={(isAudience || isHost) && viewerFullscreen ? "flex-1 min-h-0 [&>div]:h-full [&>div]:min-h-0" : ""}>
            <PodcastVideoGrid
              participants={visible}
              isRecording={isRecording}
              localId={me?.id}
              layout={activeLayout}
              bg={bg}
              onProcessedLocalTrack={handleProcessedLocalTrack}
            />
          </div>

          {captionsOn && liveCaption && (
            <div className={`pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-4 max-w-[80%] text-center ${
              captionStyle === "bold" ? "text-2xl md:text-3xl font-bold text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]"
              : captionStyle === "subtitle" ? "text-base md:text-lg text-white bg-black/70 px-3 py-1 rounded"
              : captionStyle === "karaoke" ? "text-xl md:text-2xl font-semibold text-yellow-300 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]"
              : "text-base md:text-lg text-white bg-black/50 px-3 py-1 rounded"
            }`}>
              {liveCaption}
            </div>
          )}

          {editing && (
            <PodcastEditorPro
              initial={{ id: editing.id, name: editing.name, url: editing.url, blob: editing.blob, durationMs: editing.durationMs }}
              onClose={() => setEditing(null)}
              onSaveToProject={async (blob, mime, ext) => {
                const title = scheduled?.title?.trim() || "Podcast";
                const id = `pf-edit-${Date.now()}`;
                const name = `${safeName(title)}-edited-${stampStr()}.${ext}`;
                await PodcastFinals.save({
                  id, sessionId, title, name, mime, ext, blob,
                  createdAt: Date.now(),
                  durationMs: editing.durationMs,
                  edited: true,
                  hostName: displayName,
                });
                const url = URL.createObjectURL(blob);
                setRecordings((rs) => [{
                  id, name, blob, url, mime,
                  createdAt: Date.now(),
                  durationMs: editing.durationMs,
                  trimStart: 0, trimEnd: editing.durationMs,
                }, ...rs]);
              }}
            />
          )}
        </main>

        {!isAudience && !(isHost && viewerFullscreen) && (
          <PodcastSidebar
            tab={tab} setTab={setTab}
            participants={visible}
            chat={chat} chatInput={chatInput} setChatInput={setChatInput} sendChat={sendChat}
            recordings={recordings}
            onDownload={downloadRec}
            onDelete={deleteRec}
            onRename={renameRec}
            onEdit={(r: LocalRecording) => setEditing(r)}
            isHost={isHost}
            onMuteParticipant={(name: string) => { doorman.forceMute(name); toast({ title: `Muted ${name}` }); }}
            onKickParticipant={(name: string) => {
              if (!confirm(`Remove ${name} from the podcast?`)) return;
              doorman.kick(name, "Removed by host", room.participants.find((p) => p.name === name && !p.isLocal)?.id);
              toast({ title: `Removed ${name}` });
            }}
          />
        )}

      </div>

      {isHost && radioAudioMode && radioStationId && (
        <RadioMusicDeck stationId={radioStationId} room={room} />
      )}

      {isHost && viewerFullscreen ? (
        <button
          type="button"
          onClick={toggleViewerFullscreen}
          className="fixed right-3 top-3 z-[220] flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur"
          aria-label="Exit full screen"
        >
          <Minimize2 className="h-5 w-5" />
        </button>
      ) : (isAudience || isAcceptedCallIn) ? (
        viewerFullscreen ? (
          <button
            type="button"
            onClick={toggleViewerFullscreen}
            className="fixed right-3 top-3 z-[220] flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur"
            aria-label="Exit full screen"
          >
            <Minimize2 className="h-5 w-5" />
          </button>
        ) : (
        <div className="sticky bottom-0 z-40 flex items-center justify-between gap-3 border-t border-zinc-800 bg-zinc-950/95 px-4 py-3 backdrop-blur">
          <div>
            <p className="text-xs font-black text-white">{isAcceptedCallIn ? "On air by phone" : "Listening to the live broadcast"}</p>
            <p className="text-[10px] text-zinc-500">
              {isAcceptedCallIn
                ? "Audio caller · microphone on · camera disabled"
                : `${listenerCount} listening · audience mode · your camera and microphone are off`}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {!isAcceptedCallIn && callInsEnabled && (
              <Button
                variant="secondary"
                onClick={requestCallIn}
                disabled={doorman.status === "requesting" || stageCount >= 4}
                className="gap-1.5"
              >
                <PhoneCall className="h-4 w-4" />
                {stageCount >= 4 ? "Line Full" : doorman.status === "requesting" ? "On Hold…" : "Call In"}
              </Button>
            )}
            <Button variant="secondary" onClick={() => void leave()}>Leave</Button>
          </div>
        </div>
        )
      ) : (
        <PodcastControlBar
          isRecording={isRecording}
          isPaused={isPaused}
          micOn={me?.micOn ?? false}
          camOn={me?.camOn ?? false}
          screenOn={screenOn}
          canRecord={isHost && room.connState === "connected"}
          isHost={isHost}
          onStart={startRecording}
          onStop={stopRecording}
          onPause={togglePause}
          onMic={toggleMic}
          onCam={toggleCam}
          onScreen={toggleScreen}
          onLeave={leave}
          onLayout={() => setLayoutSheetOpen(true)}
          audioOnly={radioAudioMode}
        />
      )}

      {layoutSheetOpen && (
        <LayoutSheet
          onClose={() => setLayoutSheetOpen(false)}
          activeLayout={activeLayout}
          setActiveLayout={setActiveLayout}
          captionsOn={captionsOn}
          setCaptionsOn={setCaptionsOn}
          captionStyle={captionStyle}
          setCaptionStyle={setCaptionStyle}
          bg={bg}
          setBg={setBg}
        />
      )}

      {!isAudience && (
        <PodcastInviteSheet
          open={inviteOpen}
          onClose={() => setInviteOpen(false)}
          sessionId={sessionId}
          isHost={isHost}
          security={effectiveSecurity}
          onSecurityChange={(next) => setSecurity(fromRadio ? { ...next, admission: "approval" } : next)}
          radioStationId={radioStationId}
        />
      )}

      {/* Host radio call switchboard — draggable, minimizable, four numbered hold lines. */}
      {isHost && fromRadio && callInsEnabled && (
        <div
          ref={callBoardRef}
          className={
            "fixed z-[240] select-none rounded-2xl border border-zinc-700 bg-black/95 shadow-2xl backdrop-blur " +
            (callBoardMinimized ? "w-44 p-2" : "w-[min(22rem,calc(100vw-24px))] max-h-[55vh] overflow-y-auto p-3")
          }
          style={{ left: callBoardPos.x, top: callBoardPos.y, touchAction: "none" }}
        >
          <div
            className="flex cursor-grab touch-none items-center justify-between gap-2 active:cursor-grabbing"
            onPointerDown={startCallBoardDrag}
            onPointerMove={moveCallBoard}
            onPointerUp={endCallBoardDrag}
            onPointerCancel={endCallBoardDrag}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.9)]" />
              <div className="min-w-0">
                <p className="truncate text-[10px] font-black uppercase tracking-[0.18em] text-red-400">YAJ Radio</p>
                <p className="truncate text-xs font-black text-white">{callBoardMinimized ? "Call Board" : "Call Controller · 1–4"}</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2 py-1 text-[9px] font-bold text-zinc-400">
                {doorman.pending.filter((req) => req.requestType === "call-in").length}/4
              </span>
              <button
                type="button"
                onClick={() => setCallBoardMinimized((value) => !value)}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-sm font-black text-zinc-200"
                aria-label={callBoardMinimized ? "Expand call board" : "Minimize call board"}
              >
                {callBoardMinimized ? "+" : "−"}
              </button>
            </div>
          </div>

          {!callBoardMinimized && (
            <>
              <div className="mt-3 h-px bg-gradient-to-r from-red-500/50 via-zinc-700 to-emerald-500/50" />

          <div className="grid grid-cols-4 gap-2">
            {[0, 1, 2, 3].map((slot) => {
              const req = doorman.pending.filter((item) => item.requestType === "call-in")[slot];
              const active = Boolean(req && activeScreenReqId === req.reqId);
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={!req}
                  onClick={() => {
                    if (!req) return;
                    if (active) {
                      doorman.stopScreen(req.reqId);
                      setActiveScreenReqId(null);
                      return;
                    }
                    if (activeScreenReqId) doorman.stopScreen(activeScreenReqId);
                    doorman.startScreen(req.reqId);
                    setActiveScreenReqId(req.reqId);
                  }}
                  className={
                    "relative min-h-20 rounded-xl border p-2 text-center transition " +
                    (active
                      ? "border-emerald-400 bg-emerald-500/20 shadow-[0_0_22px_rgba(16,185,129,0.35)]"
                      : req
                        ? "border-amber-400/70 bg-amber-500/10 hover:border-amber-300"
                        : "border-zinc-800 bg-zinc-950 text-zinc-700")
                  }
                >
                  <span className={"block text-2xl font-black " + (active ? "text-emerald-300" : req ? "text-amber-300" : "text-zinc-700")}>{slot + 1}</span>
                  <span className="mt-1 block truncate text-[9px] font-bold uppercase tracking-wide">
                    {req ? (active ? "SCREEN" : "HOLD") : "EMPTY"}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
            Tap a numbered line to talk with that caller off-stage. Tap it again to close the screening line.
          </p>

          <div className="mt-3 space-y-2">
            {doorman.pending.filter((req) => req.requestType === "call-in").slice(0, 4).map((req, index) => (
              <div key={req.reqId} className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 p-2">
                <span className={"flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-black " + (activeScreenReqId === req.reqId ? "bg-emerald-500 text-white" : "bg-amber-500/20 text-amber-300")}>
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-white">{req.name}</p>
                  <p className="text-[9px] uppercase tracking-wider text-zinc-500">
                    {activeScreenReqId === req.reqId ? "Screening · mic open" : "On hold · listening"}
                  </p>
                </div>
                <Button
                  size="sm"
                  className="h-8 bg-emerald-600 px-2 text-[10px] hover:bg-emerald-500"
                  disabled={stageCount >= 4}
                  onClick={() => {
                    if (stageCount >= 4) {
                      toast({ title: "Stage full", description: "A maximum of 4 people can be on the broadcast." });
                      return;
                    }
                    if (activeScreenReqId === req.reqId) setActiveScreenReqId(null);
                    doorman.accept(req.reqId);
                  }}
                >
                  {stageCount >= 4 ? "Full" : "Accept"}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 px-2 text-[10px]"
                  onClick={() => {
                    if (activeScreenReqId === req.reqId) setActiveScreenReqId(null);
                    doorman.reject(req.reqId, "Declined by host");
                  }}
                >
                  Decline
                </Button>
              </div>
            ))}
          </div>

          {activeAudioCallers.length > 0 && (
            <div className="mt-3 border-t border-zinc-800 pt-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[9px] font-black uppercase tracking-[0.16em] text-emerald-300">On Air Callers</p>
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
                  {activeAudioCallers.length} active
                </span>
              </div>
              <div className="space-y-2">
                {activeAudioCallers.map((caller) => (
                  <div key={caller.id} className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.07] p-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-xs font-black text-white">
                      ON
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-white">{caller.name}</p>
                      <p className="text-[9px] uppercase tracking-wider text-emerald-300">Audio only · on air</p>
                    </div>
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-8 px-2 text-[10px]"
                      onClick={() => {
                        doorman.kick(caller.name, "Host ended your call", caller.id);
                        toast({ title: "Caller removed", description: `${caller.name} was taken off air. The broadcast is still live.` });
                      }}
                    >
                      End Call
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
            </>
          )}
        </div>
      )}

      {/* Host: normal invited-guest waiting room requests. */}
      {isHost && doorman.pending.some((req) => req.requestType !== "call-in") && (
        <div className="fixed left-3 top-16 z-50 w-80 max-w-[calc(100vw-1.5rem)] space-y-2">
          {doorman.pending.filter((req) => req.requestType !== "call-in").map((req) => (
            <div key={req.reqId} className="rounded-xl border border-primary/50 bg-zinc-900 p-3 shadow-xl shadow-primary/30">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="mb-0.5 flex items-center gap-1 text-xs uppercase tracking-wider text-primary">
                    <Shield className="h-3 w-3" /> Waiting room
                  </div>
                  <div className="truncate text-sm font-medium">{req.name} wants to join</div>
                </div>
                <button onClick={() => doorman.reject(req.reqId)} className="rounded p-1 hover:bg-zinc-800" aria-label="Dismiss">
                  <X className="h-3.5 w-3.5 text-zinc-400" />
                </button>
              </div>
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  className="flex-1 bg-emerald-600 hover:bg-emerald-500"
                  disabled={stageCount >= 4 || (security.visibility === "password" && !doorman.validatePassword(req.password))}
                  onClick={() => {
                    if (stageCount >= 4) {
                      doorman.reject(req.reqId, "The broadcast stage is full");
                      toast({ title: "Stage full", description: "A maximum of 4 people can be on the broadcast." });
                      return;
                    }
                    doorman.accept(req.reqId);
                  }}
                >
                  {stageCount >= 4 ? "Stage Full" : "Accept"}
                </Button>
                <Button size="sm" variant="destructive" className="flex-1" onClick={() => doorman.reject(req.reqId, "Declined by host")}>Decline</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Guest: scheduled-time gate */}
      {!isHost && !isAudience && (joinGate.kind === "too-early" || joinGate.kind === "ended" || joinGate.kind === "cancelled") && (
        <ScheduledGateOverlay
          gate={joinGate}
          session={scheduled!}
          onLeave={returnToSource}
        />
      )}

      {/* Guest: waiting room overlay (only once join window is open) */}
      {!isHost && !isAudience && (joinGate.kind === "open" || joinGate.kind === "live" || joinGate.kind === "unscheduled") && doorman.status !== "accepted" && (
        <GuestWaitingOverlay
          status={doorman.status}
          policy={doorman.policy}
          rejectReason={doorman.rejectReason}
          name={displayName}
          pwdValue={pwdPrompt}
          onPwdChange={setPwdPrompt}
          onSubmitPwd={() => doorman.requestJoin(pwdPrompt, isCallIn ? "call-in" : "guest")}
          onLeave={returnToSource}
        />
      )}
    </div>
  );
};

const GuestWaitingOverlay = ({
  status, policy, rejectReason, name, pwdValue, onPwdChange, onSubmitPwd, onLeave,
}: {
  status: string;
  policy: { visibility: string; requiresPassword: boolean };
  rejectReason: string | null;
  name: string;
  pwdValue: string;
  onPwdChange: (v: string) => void;
  onSubmitPwd: () => void;
  onLeave: () => void;
}) => (
  <div className="fixed inset-0 z-[80] bg-zinc-950/95 backdrop-blur grid place-items-center p-4">
    <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-center">
      <div className="w-14 h-14 rounded-full bg-primary/15 border border-primary/30 grid place-items-center mx-auto mb-3">
        <Shield className="w-6 h-6 text-primary" />
      </div>
      {status === "ended" ? (
        <>
          <h2 className="text-lg font-semibold mb-1">Session ended</h2>
          <p className="text-sm text-zinc-400 mb-4">{rejectReason || "The host ended the podcast."}</p>
          <Button variant="secondary" onClick={onLeave} className="w-full">Back to Podcast Home</Button>
        </>
      ) : status === "rejected" ? (
        <>
          <h2 className="text-lg font-semibold mb-1">Entry declined</h2>
          <p className="text-sm text-zinc-400 mb-4">{rejectReason || "The host did not accept your request."}</p>
          <Button variant="secondary" onClick={onLeave} className="w-full">Back to Podcast Home</Button>
        </>
      ) : policy.requiresPassword && status === "idle" ? (
        <>
          <h2 className="text-lg font-semibold mb-1">Password required</h2>
          <p className="text-sm text-zinc-400 mb-4">This room is password protected.</p>
          <Input
            type="password"
            value={pwdValue}
            onChange={(e) => onPwdChange(e.target.value)}
            placeholder="Enter room password"
            className="bg-zinc-950 border-zinc-700 mb-3"
            onKeyDown={(e) => { if (e.key === "Enter") onSubmitPwd(); }}
          />
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onLeave} className="flex-1">Cancel</Button>
            <Button onClick={onSubmitPwd} disabled={!pwdValue} className="flex-1">Request to join</Button>
          </div>
        </>
      ) : (
        <>
          <h2 className="text-lg font-semibold mb-1">Waiting for host…</h2>
          <p className="text-sm text-zinc-400 mb-4">
            Hi {name}, your request was sent. The host will let you in shortly.
          </p>
          <div className="flex items-center justify-center gap-2 text-xs text-primary mb-4">
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse [animation-delay:150ms]" />
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse [animation-delay:300ms]" />
          </div>
          <Button variant="secondary" onClick={onLeave} className="w-full">Cancel</Button>
        </>
      )}
    </div>
  </div>
);

/* ===================== Subcomponents ===================== */

const RadioMusicDeck = ({ stationId, room }: { stationId: string; room: any }) => {
  const [stationMode, setStationMode] = useState<"music" | "podcast">("music");
  const [tracks, setTracks] = useState<{ id: string; title: string; audioUrl: string }[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [mixReady, setMixReady] = useState(false);
  const [micLevel, setMicLevel] = useState(1);
  const [musicLevel, setMusicLevel] = useState(0.75);
  const audioRef = useRef<HTMLAudioElement>(null);
  const mixRef = useRef<{
    ctx: AudioContext;
    micStream: MediaStream;
    micGain: GainNode;
    musicGain: GainNode;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data: station } = await (supabase as any)
        .from("radio_stations")
        .select("owner_user_id,programming_mode")
        .eq("id", stationId)
        .maybeSingle();
      if (!active || !station) return;
      const mode = station.programming_mode === "podcast" ? "podcast" : "music";
      setStationMode(mode);
      if (mode !== "music") return;

      const { data } = await (supabase as any)
        .from("songs")
        .select("id,title,audio_url,on_radio")
        .eq("user_id", station.owner_user_id)
        .eq("on_radio", true)
        .order("created_at", { ascending: false });
      if (!active) return;
      setTracks(
        (data || [])
          .filter((item: any) => !!item.audio_url)
          .map((item: any) => ({
            id: item.id,
            title: item.title,
            audioUrl: getR2DownloadUrl(item.audio_url),
          })),
      );
    })();
    return () => { active = false; };
  }, [stationId]);

  useEffect(() => {
    if (mixRef.current) {
      mixRef.current.micGain.gain.value = micLevel;
      mixRef.current.musicGain.gain.value = musicLevel;
    }
  }, [micLevel, musicLevel]);

  useEffect(() => {
    const audio = audioRef.current;
    const current = tracks[index];
    if (!audio || !current) return;
    audio.src = current.audioUrl;
    audio.currentTime = 0;
    if (playing) void audio.play().catch(() => setPlaying(false));
  }, [index, tracks]);

  useEffect(() => () => {
    try { audioRef.current?.pause(); } catch {}
    const mix = mixRef.current;
    mixRef.current = null;
    mix?.micStream.getTracks().forEach((track) => {
      try { track.stop(); } catch {}
    });
    try { void mix?.ctx.close(); } catch {}
  }, []);

  if (stationMode !== "music") return null;

  const setupMix = async () => {
    if (mixRef.current) return true;
    const audio = audioRef.current;
    if (!audio || !navigator.mediaDevices?.getUserMedia) return false;

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new AudioContextCtor();
      await ctx.resume();

      const destination = ctx.createMediaStreamDestination();
      const micSource = ctx.createMediaStreamSource(micStream);
      const musicSource = ctx.createMediaElementSource(audio);
      const micGain = ctx.createGain();
      const musicGain = ctx.createGain();
      micGain.gain.value = micLevel;
      musicGain.gain.value = musicLevel;

      micSource.connect(micGain).connect(destination);
      musicSource.connect(musicGain).connect(destination);
      musicSource.connect(ctx.destination);

      const mixedTrack = destination.stream.getAudioTracks()[0];
      await room.replaceAudioTrack(mixedTrack);
      mixRef.current = { ctx, micStream, micGain, musicGain };
      setMixReady(true);
      return true;
    } catch (error: any) {
      toast({
        title: "Could not start music mixer",
        description: error?.message || "Microphone access is required to talk over station music.",
        variant: "destructive",
      });
      return false;
    }
  };

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio || !tracks.length) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    if (!(await setupMix())) return;
    void audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };

  const next = () => {
    if (!tracks.length) return;
    setIndex((value) => (value + 1) % tracks.length);
  };

  return (
    <div className="border-b border-zinc-800 bg-zinc-950/95 px-3 py-3">
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="metadata"
        onEnded={next}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        className="hidden"
      />
      <div className="mx-auto flex max-w-4xl items-center gap-3 rounded-2xl border border-violet-500/25 bg-violet-500/[0.07] p-3">
        <div className="min-w-0 flex-1">
          <p className="text-[9px] font-black uppercase tracking-[0.16em] text-violet-300">Live Music Deck</p>
          <p className="truncate text-sm font-black text-white">
            {tracks[index]?.title || "Add songs to YAJ Radio to build your live playlist"}
          </p>
          <p className="mt-0.5 text-[10px] text-zinc-500">
            {mixReady ? "Mic + music are mixed into the live station feed" : "Press Play to enable mic + music mixing"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={!tracks.length}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-violet-600 text-white disabled:opacity-40"
        >
          {playing ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={next}
          disabled={!tracks.length}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 disabled:opacity-40"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>
      {tracks.length > 0 && (
        <div className="mx-auto mt-2 grid max-w-4xl grid-cols-2 gap-3">
          <label className="text-[9px] font-bold uppercase tracking-wide text-zinc-500">
            Mic
            <input
              type="range"
              min={0}
              max={1.25}
              step={0.05}
              value={micLevel}
              onChange={(event) => setMicLevel(Number(event.target.value))}
              className="mt-1 w-full accent-violet-500"
            />
          </label>
          <label className="text-[9px] font-bold uppercase tracking-wide text-zinc-500">
            Music
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={musicLevel}
              onChange={(event) => setMusicLevel(Number(event.target.value))}
              className="mt-1 w-full accent-violet-500"
            />
          </label>
        </div>
      )}
    </div>
  );
};

const ScreeningAudio = ({ track }: { track: MediaStreamTrack }) => {
  const ref = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.srcObject = new MediaStream([track]);
    audio.muted = false;
    audio.volume = 1;
    void audio.play().catch(() => {});

    const retry = () => {
      void audio.play().catch(() => {});
    };
    window.addEventListener("pointerdown", retry, { passive: true });
    window.addEventListener("touchend", retry, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", retry);
      window.removeEventListener("touchend", retry);
      audio.srcObject = null;
    };
  }, [track]);

  return <audio ref={ref} autoPlay playsInline className="hidden" />;
};

const ConnBadge = ({ state, count }: { state: string; count: number }) => {
  const map: Record<string, { dot: string; label: string }> = {
    idle: { dot: "bg-zinc-500", label: "Idle" },
    connecting: { dot: "bg-amber-400 animate-pulse", label: "Connecting" },
    connected: { dot: "bg-emerald-400", label: `Live · ${count}` },
    error: { dot: "bg-red-500", label: "Error" },
    disconnected: { dot: "bg-zinc-500", label: "Disconnected" },
  };
  const m = map[state] ?? map.idle;
  return (
    <span className="hidden sm:flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-full border border-zinc-800 bg-zinc-900">
      <span className={`w-1.5 h-1.5 rounded-full ${m.dot}`} /> {m.label}
    </span>
  );
};

const PodcastVideoGrid = ({
  participants, isRecording, localId, layout = "auto", bg, onProcessedLocalTrack,
}: {
  participants: RoomParticipant[];
  isRecording: boolean;
  localId?: string;
  layout?: string;
  bg: PodcastBg;
  onProcessedLocalTrack?: (track: MediaStreamTrack | null) => void;
}) => {
  const count = participants.length || 1;
  let cols = "grid-cols-1";
  if (layout === "split") cols = "grid-cols-1 md:grid-cols-2";
  else if (layout === "3up") cols = "grid-cols-1 md:grid-cols-3";
  else if (layout === "speaker" || layout === "pip" || layout === "screen") cols = "grid-cols-1";
  else {
    cols = count <= 1 ? "grid-cols-1"
      : count <= 2 ? "grid-cols-1 md:grid-cols-2"
      : count <= 4 ? "grid-cols-2"
      : "grid-cols-2 md:grid-cols-3";
  }
  if (participants.length === 0) {
    return <div className="rounded-xl bg-zinc-900 border border-zinc-800 aspect-video grid place-items-center text-sm text-zinc-500">Connecting to room…</div>;
  }
  if (layout === "speaker" || layout === "screen") {
    const main = participants.find((p) => !p.isHost) ?? participants[0];
    const rest = participants.filter((p) => p.id !== main.id);
    return (
      <div className="flex flex-col gap-3 flex-1 min-h-[300px]">
        <div className="flex-1"><ParticipantTile p={main} isRecording={isRecording && main.id === localId} bg={bg} onProcessedLocalTrack={onProcessedLocalTrack} /></div>
        {rest.length > 0 && (
          <div className="grid grid-cols-3 md:grid-cols-6 gap-2 h-24">
            {rest.map((p) => <ParticipantTile key={p.id} p={p} isRecording={isRecording && p.id === localId} bg={bg} onProcessedLocalTrack={onProcessedLocalTrack} />)}
          </div>
        )}
      </div>
    );
  }
  if (layout === "pip") {
    const main = participants.find((p) => !p.isHost) ?? participants[0];
    const rest = participants.filter((p) => p.id !== main.id);
    return (
      <div className="relative flex-1 min-h-[300px]">
        <ParticipantTile p={main} isRecording={isRecording && main.id === localId} bg={bg} onProcessedLocalTrack={onProcessedLocalTrack} />
        {rest[0] && (
          <div className="absolute right-3 bottom-3 w-40 md:w-56 aspect-video rounded-lg overflow-hidden border-2 border-zinc-700 shadow-xl">
            <ParticipantTile p={rest[0]} isRecording={isRecording && rest[0].id === localId} bg={bg} onProcessedLocalTrack={onProcessedLocalTrack} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className={`grid ${cols} gap-3 flex-1 min-h-[300px]`}>
      {participants.map((p) => (
        <ParticipantTile key={p.id} p={p} isRecording={isRecording && p.id === localId} bg={bg} onProcessedLocalTrack={onProcessedLocalTrack} />
      ))}
    </div>
  );
};

const QUALITY_STYLE: Record<RoomParticipant["quality"], { color: string; label: string }> = {
  excellent: { color: "text-emerald-400", label: "Excellent" },
  good: { color: "text-primary", label: "Good" },
  weak: { color: "text-amber-400", label: "Weak" },
  poor: { color: "text-red-400", label: "Poor" },
  unknown: { color: "text-zinc-400", label: "—" },
};

const ParticipantTile = ({
  p,
  isRecording,
  bg,
  onProcessedLocalTrack,
}: {
  p: RoomParticipant;
  isRecording: boolean;
  bg: PodcastBg;
  onProcessedLocalTrack?: (track: MediaStreamTrack | null) => void;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  // Only enable BG replacement for the LOCAL participant — remote tracks already
  // arrive composited from each sender's own device.
  const segEnabled = !!p.isLocal && !!p.camOn && bg.kind !== "none";
  const seg = useBackgroundReplacement(p.videoTrack || null, bg, segEnabled);

  useEffect(() => {
    if (!p.isLocal) return;
    onProcessedLocalTrack?.(seg.active ? seg.processedTrack : null);
    return () => onProcessedLocalTrack?.(null);
  }, [p.isLocal, seg.active, seg.processedTrack, onProcessedLocalTrack]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = p.videoTrack ? new MediaStream([p.videoTrack]) : null;
    }
  }, [p.videoTrack]);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.srcObject = (!p.isLocal && p.audioTrack) ? new MediaStream([p.audioTrack]) : null;
    if (!p.isLocal && p.audioTrack) {
      audio.muted = false;
      audio.volume = 1;
      void audio.play().catch(() => {
        // iOS may require a user gesture. The next tap on the room will retry.
      });
    }
  }, [p.audioTrack, p.isLocal]);

  useEffect(() => {
    if (p.isLocal) return;
    const retry = () => {
      const audio = audioRef.current;
      if (audio?.srcObject) void audio.play().catch(() => {});
    };
    window.addEventListener("pointerdown", retry, { passive: true });
    window.addEventListener("touchend", retry, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", retry);
      window.removeEventListener("touchend", retry);
    };
  }, [p.isLocal]);

  const q = QUALITY_STYLE[p.quality];

  return (
    <div className="relative rounded-xl overflow-hidden bg-zinc-900 border border-zinc-800 aspect-video">
      {p.videoTrack && p.camOn ? (
        <>
          {/* Video is always mounted so srcObject stays valid; hidden when segmentation canvas is active */}
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover ${seg.active ? "invisible" : "visible"}`}
          />
          {/* Canvas is always mounted whenever BG replacement is enabled so the hook
              can grab the ref BEFORE it flips active=true (otherwise it gets stuck loading) */}
          {segEnabled && (
            <canvas
              ref={seg.canvasRef}
              className={`absolute inset-0 w-full h-full object-cover ${seg.active ? "visible" : "invisible"}`}
            />
          )}
        </>
      ) : (
        <div className="absolute inset-0 grid place-items-center">
          <div className="w-16 h-16 rounded-full bg-gradient-to-br from-primary to-primary/40 grid place-items-center text-xl font-bold">
            {p.name[0]?.toUpperCase()}
          </div>
        </div>
      )}
      {seg.loading && !seg.active && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 text-[10px] px-2 py-0.5 rounded-full bg-black/60 border border-white/10 text-zinc-200">
          Loading background…
        </div>
      )}
      {seg.error && !seg.active && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 text-[10px] px-2 py-0.5 rounded-full bg-red-500/70 border border-white/10 text-white">
          BG off: {seg.error}
        </div>
      )}
      <audio ref={audioRef} autoPlay playsInline preload="auto" />

      <div className="absolute top-2 left-2 flex items-center gap-1.5">
        <span className="text-xs px-1.5 py-0.5 rounded bg-black/60 border border-white/10">{p.name}{p.isLocal ? " (you)" : ""}</span>
        {p.isHost && <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/80">host</span>}
      </div>

      <div className="absolute top-2 right-2 flex items-center gap-1">
        <span className={`text-[10px] px-1.5 py-0.5 rounded bg-black/60 border border-white/10 flex items-center gap-1 ${q.color}`} title={`Connection: ${q.label}`}>
          <Wifi className="w-3 h-3" /> {q.label}
        </span>
        {!p.micOn && <span className="p-1 rounded bg-red-500/80"><MicOff className="w-3 h-3" /></span>}
        {!p.camOn && <span className="p-1 rounded bg-red-500/80"><VideoOff className="w-3 h-3" /></span>}
        {isRecording && <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/80 flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />REC</span>}
      </div>

      {p.micOn && (
        <div className="absolute bottom-2 left-2 right-2 h-1.5 rounded-full bg-black/40 overflow-hidden">
          <div className="h-full bg-gradient-to-r from-primary/60 to-primary transition-[width] duration-75"
               style={{ width: `${Math.min(100, Math.round(p.level * 140))}%` }} />
        </div>
      )}
    </div>
  );
};

const PodcastControlBar = ({
  isRecording, isPaused, micOn, camOn, screenOn, canRecord, isHost,
  onStart, onStop, onPause, onMic, onCam, onScreen, onLeave, onLayout, audioOnly,
}: any) => (
  <footer className="sticky bottom-0 z-30 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur px-3 py-3">
    <div className="flex items-center justify-center gap-2 md:gap-3 flex-wrap">
      <CtrlBtn onClick={onMic} active={!micOn} label={micOn ? "Mute" : "Unmute"}>
        {micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
      </CtrlBtn>
      {!audioOnly && (
        <>
          <CtrlBtn onClick={onCam} active={!camOn} label={camOn ? "Camera off" : "Camera on"}>
            {camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
          </CtrlBtn>
          <CtrlBtn onClick={onScreen} active={screenOn} label="Share">
            <MonitorUp className="w-5 h-5" />
          </CtrlBtn>
        </>
      )}

      {isHost ? (
        !isRecording ? (
          <button
            onClick={onStart}
            disabled={!canRecord}
            title="Start recording (host)"
            aria-label="Start recording"
            className="w-10 h-10 rounded-full bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed grid place-items-center shadow-lg shadow-red-600/30"
          >
            <Circle className="w-3.5 h-3.5 fill-white text-white" />
          </button>
        ) : (
          <>
            <button onClick={onPause} title={isPaused ? "Resume" : "Pause"} aria-label="Pause recording" className="w-10 h-10 rounded-full bg-zinc-800 hover:bg-zinc-700 grid place-items-center">
              {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
            <button onClick={onStop} title="Stop recording" aria-label="Stop recording" className="w-10 h-10 rounded-full bg-red-600 hover:bg-red-500 grid place-items-center shadow-lg shadow-red-600/30">
              <Square className="w-3.5 h-3.5 fill-white text-white" />
            </button>
          </>
        )
      ) : (
        <button
          disabled
          title="Only the host can record"
          aria-label="Recording is host-only"
          className="w-10 h-10 rounded-full bg-zinc-800/60 border border-zinc-700 grid place-items-center opacity-50 cursor-not-allowed"
        >
          <Circle className="w-3.5 h-3.5 text-zinc-500" />
        </button>
      )}

      <CtrlBtn onClick={onLayout} label="Layout, captions & background">
        <LayoutGrid className="w-5 h-5" />
      </CtrlBtn>

      <button
        onClick={onLeave}
        title="Leave podcast"
        aria-label="Leave podcast"
        className="w-10 h-10 rounded-full bg-red-600 hover:bg-red-500 grid place-items-center text-white shadow-lg shadow-red-600/30"
      >
        <PhoneOff className="w-4 h-4" />
      </button>
    </div>
  </footer>
);

const CtrlBtn = ({ children, onClick, active, label, className = "" }: any) => (
  <button onClick={onClick} title={label} aria-label={label} className={`w-12 h-12 rounded-full grid place-items-center border ${active ? "bg-primary/20 border-primary text-primary" : "bg-zinc-900 border-zinc-800 hover:bg-zinc-800"} ${className}`}>
    {children}
  </button>
);

const PodcastSidebar = ({
  tab, setTab, participants, chat, chatInput, setChatInput, sendChat,
  recordings, onDownload, onDelete, onRename, onEdit,
  isHost, onMuteParticipant, onKickParticipant,
}: any) => (
  <aside className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-zinc-800 bg-zinc-950 flex flex-col max-h-[40vh] lg:max-h-none">
    <nav className="flex border-b border-zinc-800">
      <TabBtn active={tab === "people"} onClick={() => setTab("people")}><Users className="w-4 h-4" /> People</TabBtn>
      <TabBtn active={tab === "chat"} onClick={() => setTab("chat")}><MessageSquare className="w-4 h-4" /> Chat</TabBtn>
      <TabBtn active={tab === "files"} onClick={() => setTab("files")}><FolderDown className="w-4 h-4" /> YAJ Tools</TabBtn>
    </nav>
    <div className="flex-1 overflow-y-auto p-3">
      {tab === "people" && (
        <ul className="space-y-2">
          {participants.map((p: RoomParticipant) => (
            <li key={p.id} className="flex items-center justify-between p-2 rounded-lg bg-zinc-900 border border-zinc-800">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary to-primary/60 grid place-items-center text-xs font-bold shrink-0">{p.name[0]?.toUpperCase()}</div>
                <div className="min-w-0">
                  <div className="text-sm truncate">{p.name}{p.isLocal ? " (you)" : ""}</div>
                  <div className="text-[10px] uppercase tracking-wide text-zinc-500">{p.isHost ? "host" : "guest"} · <span className={QUALITY_STYLE[p.quality].color}>{QUALITY_STYLE[p.quality].label}</span></div>
                </div>
              </div>
              <div className="flex items-center gap-1 text-xs shrink-0">
                {p.micOn ? <Mic className="w-3.5 h-3.5 text-primary" /> : <MicOff className="w-3.5 h-3.5 text-red-400" />}
                {p.camOn ? <Video className="w-3.5 h-3.5 text-primary" /> : <VideoOff className="w-3.5 h-3.5 text-red-400" />}
                {isHost && !p.isLocal && (
                  <>
                    <button
                      onClick={() => onMuteParticipant?.(p.name)}
                      disabled={!p.micOn}
                      title="Mute this participant"
                      aria-label={`Mute ${p.name}`}
                      className="ml-1 p-1 rounded hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed text-amber-300"
                    >
                      <MicOff className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onKickParticipant?.(p.name)}
                      title="Remove from podcast"
                      aria-label={`Remove ${p.name}`}
                      className="p-1 rounded hover:bg-red-500/20 text-red-400"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {tab === "chat" && (
        <div className="flex flex-col h-full">
          <div className="flex-1 space-y-2 overflow-y-auto">
            {chat.length === 0 && <p className="text-xs text-zinc-500">No messages yet.</p>}
            {chat.map((m: any) => (
              <div key={m.id} className="text-sm"><span className="text-primary font-medium">{m.from}: </span>{m.text}</div>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); sendChat(); }} className="mt-2 flex gap-2">
            <Input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder="Message..." className="bg-zinc-900 border-zinc-800" />
            <Button type="submit" size="sm">Send</Button>
          </form>
        </div>
      )}
      {tab === "files" && (
        <WToolsPanel recordings={recordings} onDownload={onDownload} onDelete={onDelete} onRename={onRename} onEdit={onEdit} />
      )}
    </div>
  </aside>
);

const TabBtn = ({ children, active, onClick }: any) => (
  <button onClick={onClick} className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs border-b-2 ${active ? "border-primary text-white" : "border-transparent text-zinc-500 hover:text-zinc-300"}`}>
    {children}
  </button>
);

const RecordingFilesPanel = ({ recordings, onDownload, onDelete, onRename, onEdit }: any) => {
  if (!recordings.length) return <p className="text-xs text-zinc-500">No local recordings yet. Hit Record to capture your own track.</p>;
  return (
    <ul className="space-y-2">
      {recordings.map((r: LocalRecording) => (
        <li key={r.id} className="p-2 rounded-lg bg-zinc-900 border border-zinc-800">
          <div className="text-xs font-medium truncate">{r.name}{r.recovered && <span className="ml-1 text-amber-300">· recovered</span>}</div>
          <div className="text-[10px] text-zinc-500 mb-2">{fmtTime(r.durationMs)} · {(r.blob.size / 1024 / 1024).toFixed(1)} MB</div>
          <VideoWithPoster src={r.url} controls playsInline className="w-full rounded bg-black mb-2" />
          <div className="grid grid-cols-2 gap-1">
            <Button size="sm" variant="secondary" onClick={() => onDownload(r)} className="gap-1"><Download className="w-3 h-3" />Download</Button>
            <Button size="sm" variant="secondary" onClick={() => onEdit(r)} className="gap-1"><Edit3 className="w-3 h-3" />Edit</Button>
            <Button size="sm" variant="secondary" onClick={() => onRename(r)} className="gap-1"><Check className="w-3 h-3" />Rename</Button>
            <Button size="sm" variant="destructive" onClick={() => onDelete(r)} className="gap-1"><Trash2 className="w-3 h-3" />Delete</Button>
          </div>
        </li>
      ))}
    </ul>
  );
};

const ScheduledGateOverlay = ({
  gate, session, onLeave,
}: {
  gate: ReturnType<typeof evaluateJoinGate>;
  session: ScheduledPodcastSession;
  onLeave: () => void;
}) => {
  const title =
    gate.kind === "too-early" ? "This podcast has not started yet"
    : gate.kind === "ended" ? "This podcast has ended"
    : gate.kind === "cancelled" ? "This podcast was cancelled"
    : "Not available";
  const body =
    gate.kind === "too-early" ? `Doors open 15 minutes before the start time. Starts ${new Date(session.scheduledAt).toLocaleString()}.`
    : gate.kind === "ended" ? "The host has ended the session."
    : gate.kind === "cancelled" ? "The host cancelled this session."
    : "";
  return (
    <div className="fixed inset-0 z-[85] bg-zinc-950/95 backdrop-blur grid place-items-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-center">
        <div className="w-14 h-14 rounded-full bg-primary/15 border border-primary/30 grid place-items-center mx-auto mb-3">
          <Shield className="w-6 h-6 text-primary" />
        </div>
        <h2 className="text-lg font-semibold mb-1">{title}</h2>
        <p className="text-sm text-zinc-400 mb-4">{body}</p>
        <div className="text-xs uppercase tracking-wider text-primary mb-1">{session.title}</div>
        {gate.kind === "too-early" && (
          <div className="text-xs text-zinc-400 mb-4">Starts in ~{gate.minutesUntil} min</div>
        )}
        <Button variant="secondary" onClick={onLeave} className="w-full">Back to Podcast Home</Button>
      </div>
    </div>
  );
};

export default PodcastRoomPage;

const LayoutSheet = ({
  onClose, activeLayout, setActiveLayout, captionsOn, setCaptionsOn,
  captionStyle, setCaptionStyle, bg, setBg,
}: {
  onClose: () => void;
  activeLayout: string;
  setActiveLayout: (v: string) => void;
  captionsOn: boolean;
  setCaptionsOn: (v: boolean) => void;
  captionStyle: CaptionStyle;
  setCaptionStyle: (v: CaptionStyle) => void;
  bg: PodcastBg;
  setBg: (v: PodcastBg) => void;
}) => (
  <div className="fixed inset-0 z-[70] bg-zinc-950/80 backdrop-blur grid place-items-end md:place-items-center p-3" onClick={onClose}>
    <div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-950 p-4 md:p-5 max-h-[85vh] overflow-y-auto">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold flex items-center gap-2"><LayoutGrid className="w-4 h-4 text-primary" /> Layout, captions & background</h2>
        <button onClick={onClose} className="p-1 rounded hover:bg-zinc-800" aria-label="Close"><X className="w-4 h-4 text-zinc-400" /></button>
      </div>

      <section className="mb-5">
        <h3 className="text-xs uppercase tracking-wider text-zinc-500 mb-2">Layout</h3>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              onClick={() => setActiveLayout(l.id)}
              className={`p-1.5 rounded-md border text-left text-[10px] transition ${activeLayout === l.id ? "border-primary bg-primary/15 text-foreground ring-1 ring-primary" : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700"}`}
            >
              <div className="aspect-[16/9] mb-1 rounded overflow-hidden bg-zinc-950">
                {l.thumb}
              </div>
              {l.label}
            </button>
          ))}
        </div>
      </section>

      <section className="mb-5">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs uppercase tracking-wider text-zinc-500 flex items-center gap-1.5"><Captions className="w-3.5 h-3.5" /> Live captions</h3>
          <label className="inline-flex items-center gap-2 text-xs">
            <input type="checkbox" checked={captionsOn} onChange={(e) => setCaptionsOn(e.target.checked)} className="accent-primary" />
            {captionsOn ? "On" : "Off"}
          </label>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {(["clean", "bold", "subtitle", "karaoke"] as CaptionStyle[]).map((s) => (
            <button
              key={s}
              disabled={!captionsOn}
              onClick={() => setCaptionStyle(s)}
              className={`p-2 rounded-md border text-[11px] capitalize ${captionStyle === s ? "border-primary bg-primary/15 text-foreground" : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700"} disabled:opacity-40`}
            >
              {s}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[10px] text-zinc-500">Captions are generated locally on your device (Web Speech API). Each participant can turn them on/off independently.</p>
      </section>

      <section>
        <h3 className="text-xs uppercase tracking-wider text-zinc-500 mb-2 flex items-center gap-1.5"><ImageIcon className="w-3.5 h-3.5" /> Virtual background</h3>
        <p className="text-[10px] text-zinc-500 mb-3">Replaces what's behind YOU on camera using on-device AI (only applies to your own video).</p>
        <PodcastBackgroundPicker value={bg} onChange={setBg} />
      </section>
    </div>
  </div>
);


const WToolsPanel = ({ recordings, onDownload, onDelete, onRename, onEdit }: any) => {
  const [nr, setNr] = useState(false);
  const [aec, setAec] = useState(true);
  const [voice, setVoice] = useState("none");
  return (
    <div className="space-y-3">
      <section className="rounded-lg bg-zinc-900 border border-zinc-800 p-3">
        <p className="text-[10px] uppercase tracking-wider text-zinc-500 mb-2 flex items-center gap-1.5"><Wand2 className="w-3 h-3" /> Audio effects</p>
        <label className="flex items-center justify-between py-1.5 text-xs"><span>Noise reduction</span>
          <input type="checkbox" checked={nr} onChange={(e) => setNr(e.target.checked)} className="accent-primary" />
        </label>
        <label className="flex items-center justify-between py-1.5 text-xs"><span>Echo cancellation</span>
          <input type="checkbox" checked={aec} onChange={(e) => setAec(e.target.checked)} className="accent-primary" />
        </label>
        <div className="mt-2">
          <label className="text-[10px] uppercase tracking-wider text-zinc-500 block mb-1">AI voice preset</label>
          <select value={voice} onChange={(e) => setVoice(e.target.value)} className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs">
            <option value="none">None (natural)</option>
            <option value="broadcast">Broadcast warmth</option>
            <option value="podcast">Podcast clarity</option>
            <option value="bass">Bass boost</option>
            <option value="bright">Bright presence</option>
          </select>
        </div>
        <p className="text-[10px] text-zinc-500 mt-2">Settings apply on your next recording.</p>
      </section>

      <section>
        <p className="text-[10px] uppercase tracking-wider text-zinc-500 mb-2">This session's recordings</p>
        <RecordingFilesPanel recordings={recordings} onDownload={onDownload} onDelete={onDelete} onRename={onRename} onEdit={onEdit} />
      </section>
    </div>
  );
};
