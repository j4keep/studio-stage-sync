import { useState, type ReactNode } from "react";
import { ArrowLeft, Bot, Play, Trophy, UserRound, X, Users, ChevronRight, Volume2, VolumeX, CircleDot, Grid3X3, Brain, Zap, Candy, Target } from "lucide-react";
import { GameMatchup, GameRecordStats } from "@/components/games/GameQuickActions";
import CharacterSkinPickerSheet from "@/components/CharacterSkinPickerSheet";

type Player = { name: string; avatarUrl?: string | null; isComputer?: boolean };

type Props = {
  open: boolean;
  title: string;
  subtitle: string;
  onStart: () => void;
  onBack: () => void;
  me: Player;
  them: Player;
  stats?: GameRecordStats | null;
  matchups?: GameMatchup[];
  onPlaySolo?: () => void;
  onQuickMatch?: () => void;
  /** Overrides the solo action's label, e.g. "Solo Mode\nNo timer" for score-attack games. */
  soloLabel?: string;
  /** Optional key art shown behind the splash, like the pool table's billiards poster. */
  artUrl?: string;
  /** Shows a "Customize Character" button that opens the shared skin-tone picker — only
   *  meaningful for games that render the illustrated ObbyAvatar-based character. */
  showCharacterCustomize?: boolean;
  /** Optional game-specific controls shown above the main Play button. */
  extraContent?: ReactNode;
  muted?: boolean;
  onToggleMute?: () => void;
  soloOnly?: boolean;
  customActions?: { title: string; detail: string; icon: typeof Play; action: () => void }[];
  recordOverride?: () => void;
};

const ACCENT = "#38bdf8";
const themes = [
  { match: /hockey/i, icon: CircleDot, tagline: "Own the rink.", color: "#38bdf8" },
  { match: /bingo/i, icon: Grid3X3, tagline: "Find your winning line.", color: "#f5c45e" },
  { match: /connect/i, icon: CircleDot, tagline: "Think ahead. Connect four.", color: "#fb7185" },
  { match: /trivia/i, icon: Brain, tagline: "Put your knowledge to the test.", color: "#a78bfa" },
  { match: /tic.tac/i, icon: Grid3X3, tagline: "Three in a row. One winner.", color: "#c084fc" },
  { match: /sugar/i, icon: Candy, tagline: "Collect. Escape. Beat the rush.", color: "#f472b6" },
  { match: /dash/i, icon: Zap, tagline: "Stay quick. Beat your best.", color: "#22d3ee" },
];
export default function GameIntro({
  open,
  title,
  subtitle,
  onStart,
  onBack,
  them,
  stats,
  matchups,
  onPlaySolo,
  onQuickMatch,
  soloLabel,
  artUrl,
  showCharacterCustomize,
  extraContent, muted, onToggleMute, soloOnly = false, customActions = [], recordOverride,
}: Props) {
  const [showSkinPicker, setShowSkinPicker] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  if (!open) return null;
  const theme = themes.find(t => t.match.test(title)) || {icon: Target, tagline:"Your game. Your challenge.",color:ACCENT};
  const Emblem = theme.icon;
  const actions = [
    ...(!soloOnly && !them.isComputer ? [{icon:Play,title:"Continue Match",detail:"Enter your current match",action:onStart}] : []),
    {icon:Bot,title:"Play Solo",detail:soloLabel?.replace(/\n/g," · ") || (soloOnly?"Beat your personal best":"Play against the computer"),action:them.isComputer || soloOnly ? onStart : onPlaySolo || onStart},
    ...(onQuickMatch && !soloOnly ? [{icon:Users,title:"Challenge a Friend",detail:"Find and invite another YAJ member",action:onQuickMatch}] : []),
    ...customActions,
    {icon:Trophy,title:"My Record",detail:soloOnly?"Personal best and game records":"Wins, losses and recent matches",action:recordOverride || (()=>setRecordOpen(true))},
  ];
  return <div className="fixed inset-0 z-[70] overflow-hidden bg-[#101923] text-white">
    {artUrl && <img src={artUrl} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20"/>}
    <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#101923]/95 via-[#101923]/85 to-[#071018]/90"/>
    <div className="relative flex h-full flex-col overflow-y-auto" style={{paddingLeft:"max(1rem,env(safe-area-inset-left))",paddingRight:"max(1rem,env(safe-area-inset-right))",paddingTop:"max(.75rem,env(safe-area-inset-top))",paddingBottom:"max(.75rem,env(safe-area-inset-bottom))"}}>
      <div className="flex shrink-0 items-center justify-between">
        <button type="button" onClick={onBack} className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-xs font-bold"><ArrowLeft className="h-4 w-4"/> Exit</button>
        <div className="flex items-center gap-2">
          {showCharacterCustomize && <button type="button" onClick={()=>setShowSkinPicker(true)} className="rounded-full bg-white/10 p-2" aria-label="Customize character"><UserRound className="h-4 w-4"/></button>}
          {onToggleMute && <button type="button" onClick={onToggleMute} aria-label={muted?"Unmute":"Mute"} className="rounded-full bg-white/10 p-2">{muted?<VolumeX className="h-4 w-4"/>:<Volume2 className="h-4 w-4"/>}</button>}
        </div>
      </div>
      <div className="mx-auto my-auto grid w-full max-w-3xl items-center gap-4 py-5 landscape:grid-cols-[0.85fr_1.15fr]">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full border border-white/20 bg-gradient-to-br from-[#354354] to-[#101923] shadow-xl"><Emblem className="h-8 w-8" style={{color:theme.color}}/></div>
          <h1 className="text-2xl font-black uppercase tracking-tight">{/^YAJ/i.test(title)?title:"YAJ "+title}</h1>
          <p className="mt-1 text-sm text-slate-300">{theme.tagline}</p>
          <p className="mt-2 text-xs text-slate-400">{subtitle}</p>
        </div>
        <div className="space-y-2">
          {extraContent}
          {actions.map(({icon:Icon,title:label,detail,action})=><button key={label} type="button" onClick={action} className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-[#1b2b3b] px-3 py-3 text-left transition active:scale-[.98]"><Icon className="h-5 w-5 shrink-0" style={{color:theme.color}}/><span className="min-w-0 flex-1"><span className="block text-sm font-bold">{label}</span><span className="block text-xs text-slate-300">{detail}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-slate-400"/></button>)}
        </div>
      </div>
    </div>
    {recordOpen && <div className="absolute inset-0 z-20 flex items-end bg-black/70" onClick={()=>setRecordOpen(false)}>
      <div className="max-h-[85%] w-full overflow-y-auto rounded-t-3xl border-t border-white/15 bg-[#091019] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]" onClick={e=>e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-black">Your record</h2><button type="button" onClick={()=>setRecordOpen(false)} aria-label="Close" className="rounded-full bg-white/10 p-2"><X className="h-4 w-4"/></button></div>
        <div className="grid grid-cols-2 gap-2">{[["Played",stats?.played],["Wins",stats?.wins],["Losses",stats?.losses],["Best score",stats?.highScore],["Best run",stats?.bestStreak]].map(([label,value])=><div key={label} className="rounded-xl border border-white/10 bg-white/5 p-3 text-center"><p className="text-lg font-black">{value??0}</p><p className="text-xs text-slate-400">{label}</p></div>)}</div>
        <h3 className="mt-4 text-sm font-bold">Recent matches</h3>
        <div className="mt-2 space-y-2">{(matchups||[]).map(m=><div key={m.id} className="flex items-center justify-between rounded-xl bg-white/5 p-3"><div><p className="text-sm font-bold">{m.label}</p><p className="text-xs text-slate-400">{m.detail}</p></div><span className="text-xs uppercase">{m.outcome==="open"?"In play":m.outcome}</span></div>)}{!matchups?.length&&<p className="text-xs text-slate-400">No recent matches yet.</p>}</div>
      </div>
    </div>}
    {showCharacterCustomize && showSkinPicker && <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 px-6" onClick={()=>setShowSkinPicker(false)}><div className="w-full max-w-xs rounded-2xl border border-white/15 bg-[#101923] p-4" onClick={e=>e.stopPropagation()}><div className="mb-2 flex items-center justify-between"><p className="font-bold">Customize Character</p><button type="button" onClick={()=>setShowSkinPicker(false)} aria-label="Close"><X className="h-4 w-4"/></button></div><CharacterSkinPickerSheet/></div></div>}
  </div>;
}
