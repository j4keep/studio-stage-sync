import { useState } from "react";
import { ArrowLeft, Volume2, VolumeX, X, Bot, Users, Globe, Trophy, ChevronRight } from "lucide-react";
import art from "@/assets/games/yaj-billiards-intro.png.asset.json";

export type PoolMatchup = {
  id: string;
  label: string;
  detail: string;
  outcome: "win" | "loss" | "open";
};

export type PoolStats = {
  played: number;
  wins: number;
  losses: number;
  bestStreak: number;
  highScore: number;
};

type Props = {
  open: boolean;
  subtitle: string;
  muted: boolean;
  onToggleMute: () => void;
  onStart: () => void;
  onBack: () => void;
  stats?: PoolStats | null;
  matchups?: PoolMatchup[];
  onPlaySolo?: () => void;
  onQuickMatch?: () => void;
  onOnlineMatch?: () => void;
  onDifficulty?: (difficulty: "easy" | "medium" | "hard") => void;
  resumeMatch?: boolean;
};

/** Pre-game splash for 8-ball pool — YAJ Billiards key art with functional quick-action row. */
export default function PoolIntro({
  open,
  subtitle,
  muted,
  onToggleMute,
  onStart,
  onBack,
  stats,
  matchups = [],
  onPlaySolo,
  onQuickMatch,
  onOnlineMatch,
  onDifficulty,
  resumeMatch = false,
}: Props) {
  const [sheet, setSheet] = useState(false);
  const [chooseLevel, setChooseLevel] = useState(false);
  if (!open) return null;

  const accent = "hsl(196 92% 62%)";

  return (
    <div className="absolute inset-0 z-50 overflow-hidden animate-fade-in bg-[#07070c]">
      <img src={art.url} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25" />
      <div className="absolute inset-0 bg-gradient-to-br from-[#101923]/95 via-[#101923]/85 to-[#071018]/90" />
      <div className="relative flex h-full flex-col overflow-y-auto px-4 py-3 text-white" style={{paddingLeft:"max(1rem,env(safe-area-inset-left))",paddingRight:"max(1rem,env(safe-area-inset-right))",paddingTop:"max(.75rem,env(safe-area-inset-top))",paddingBottom:"max(.75rem,env(safe-area-inset-bottom))"}}>
        <div className="flex shrink-0 items-center justify-between">
          <button type="button" onClick={onBack} className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-xs font-bold"><ArrowLeft className="h-4 w-4"/> Exit</button>
          <button type="button" onClick={onToggleMute} aria-label={muted?"Unmute":"Mute"} className="rounded-full bg-white/10 p-2">{muted?<VolumeX className="h-4 w-4"/>:<Volume2 className="h-4 w-4"/>}</button>
        </div>
        <div className="mx-auto my-auto grid w-full max-w-3xl items-center gap-4 py-3 landscape:grid-cols-[0.85fr_1.15fr]">
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full border border-white/20 bg-gradient-to-br from-[#484e58] via-[#121417] to-black shadow-xl landscape:h-14 landscape:w-14"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-xl font-black text-black">8</span></div>
            <h1 className="text-2xl font-black tracking-tight">YAJ 8-BALL POOL</h1>
            <p className="mt-1 text-xs text-slate-300">Your table. Your challenge.</p>
            <p className="mt-2 text-[11px] text-slate-400">{subtitle}</p>
          </div>
          <div className="space-y-2">
            {resumeMatch ? <button type="button" onClick={onStart} className="w-full rounded-xl bg-sky-600 p-3 text-sm font-bold">Continue current match</button> : null}
            {[
              {icon:Bot,title:"Play Solo",desc:"Choose your computer difficulty",action:()=>setChooseLevel(v=>!v)},
              {icon:Users,title:"Challenge a Friend",desc:"Play against another YAJ member",action:()=>onQuickMatch?.()},
              {icon:Globe,title:"Online Match",desc:"Find an opponent online",action:()=>onOnlineMatch?.()},
              {icon:Trophy,title:"My Record",desc:"Wins, losses and recent matches",action:()=>setSheet(true)},
            ].map(({icon:Icon,title,desc,action})=><button key={title} type="button" onClick={action} className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-[#1b2b3b] px-3 py-2.5 text-left transition active:scale-[.98]"><Icon className="h-5 w-5 shrink-0 text-sky-400"/><span className="min-w-0 flex-1"><span className="block text-sm font-bold">{title}</span><span className="block text-[11px] text-slate-300">{desc}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-slate-400"/></button>)}
            {chooseLevel && <div className="grid grid-cols-3 gap-2">{(["easy","medium","hard"] as const).map(level=><button key={level} type="button" onClick={()=>{setChooseLevel(false);onDifficulty?.(level);onPlaySolo?.();}} className="rounded-lg border border-sky-400/40 bg-sky-500/15 p-2 text-xs font-bold capitalize">{level}</button>)}</div>}
          </div>
        </div>
      </div>

      {sheet && (
        <div className="absolute inset-0 z-10 flex items-end bg-black/70 animate-fade-in" onClick={() => setSheet(false)}>
          <div
            className="max-h-[80%] w-full overflow-y-auto rounded-t-3xl border-t p-5 text-white animate-slide-in-right"
            style={{ borderColor: accent, background: "#091019" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-lg font-black">Your pool record</h3>
              <button type="button" onClick={() => setSheet(false)} aria-label="Close" className="rounded-full bg-white/10 p-1.5">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[
                ["Played", stats?.played ?? 0],
                ["Wins", stats?.wins ?? 0],
                ["Losses", stats?.losses ?? 0],
                ["Best run", stats?.bestStreak ?? 0],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border p-2 text-center" style={{ borderColor: `${accent}55` }}>
                  <p className="text-lg font-black">{value as number}</p>
                  <p className="text-[9px] font-bold uppercase tracking-wide text-white/60">{label}</p>
                </div>
              ))}
            </div>

            <p className="mt-5 text-[10px] font-black uppercase tracking-[0.25em]" style={{ color: accent }}>
              Your matchups
            </p>
            <div className="mt-2 space-y-2 pb-2">
              {matchups.length === 0 && (
                <p className="text-xs font-semibold text-white/55">No pool matchups yet — break a rack to get on the board.</p>
              )}
              {matchups.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-xl border px-3 py-2"
                  style={{ borderColor: "rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.04)" }}
                >
                  <div>
                    <p className="text-xs font-black">{m.label}</p>
                    <p className="text-[10px] font-semibold text-white/55">{m.detail}</p>
                  </div>
                  <span
                    className="rounded-full px-2 py-0.5 text-[9px] font-black uppercase"
                    style={{
                      background:
                        m.outcome === "win" ? "hsl(145 70% 40%)" : m.outcome === "loss" ? "hsl(0 70% 45%)" : `${accent}66`,
                    }}
                  >
                    {m.outcome === "open" ? "In play" : m.outcome}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
