import { useEffect, useRef, useState } from "react";
import { HelpCircle, Music, Settings, Trophy, Volume2, VolumeX, X } from "lucide-react";
import { sugarRushSfx } from "@/lib/sugar-rush-sfx";
import { leaderboard } from "@/lib/games";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { sugarRushBg } from "./assets";
import GameIntro from "@/components/games/GameIntro";
import SugarRushTutorial from "./SugarRushTutorial";
import "./sugar-rush.css";

type Props = {
  bestScore?: number | null;
  onPlaySolo: () => void;
  onBack: () => void;
};

type LeaderRow = { user_id: string; score: number; xp: number; name: string };

/** A small, blurred Dr. Cavity silhouette drifting in the distance — a cameo, not a full
 *  character render, so the intro stays lightweight. */
export default function SugarRushIntro({ bestScore, onPlaySolo, onBack }: Props) {
  const { user } = useAuth();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [leaders, setLeaders] = useState<LeaderRow[] | null>(null);
  const [muted, setMuted] = useState(sugarRushSfx.muted);
  const [musicVol, setMusicVol] = useState(sugarRushSfx.musicVolume);
  const [sfxVol, setSfxVol] = useState(sugarRushSfx.sfxVolume);
  const unlockedRef = useRef(false);

  const unlockAudio = () => {
    if (unlockedRef.current) return;
    unlockedRef.current = true;
    void sugarRushSfx.prime().then(() => sugarRushSfx.startMusic());
  };

  useEffect(() => {
    return () => sugarRushSfx.stopMusic();
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    sugarRushSfx.setMuted(next);
  };

  const openLeaderboard = () => {
    unlockAudio();
    setLeaderboardOpen(true);
    if (leaders) return;
    void (async () => {
      const rows = await leaderboard("sugar_rush", 10);
      const ids = rows.map((r) => r.user_id);
      const { data: profiles } = ids.length
        ? await (supabase as any).from("profiles").select("user_id, display_name").in("user_id", ids)
        : { data: [] as any[] };
      const nameFor = (id: string) => profiles?.find((p: any) => p.user_id === id)?.display_name || "Player";
      setLeaders(rows.map((r) => ({ user_id: r.user_id, score: r.high_score, xp: r.xp, name: nameFor(r.user_id) })));
    })();
  };

  return (
    <div className="fixed inset-0 z-[100] bg-[#101923]" onPointerDown={unlockAudio}>
      <GameIntro open title="Sugar Rush" subtitle="Solo candy chase" soloOnly
        artUrl={sugarRushBg}
        me={{name:"You"}} them={{name:"Solo",isComputer:true}}
        onStart={()=>{unlockAudio();onPlaySolo();}} onBack={onBack}
        muted={muted} onToggleMute={toggleMute}
        stats={{played:0,wins:0,losses:0,bestStreak:0,highScore:bestScore??0}}
        customActions={[
          {title:"How to Play",detail:"Learn the controls and power-ups",icon:HelpCircle,action:()=>setTutorialOpen(true)},
          {title:"Leaderboard",detail:"Compare scores with other players",icon:Trophy,action:openLeaderboard},
          {title:"Settings",detail:"Adjust music and sound effects",icon:Settings,action:()=>setSettingsOpen(true)}
        ]}
        extraContent={<p className="text-center text-xs font-bold text-slate-300">Personal best · {(bestScore??0).toLocaleString()}</p>}
      />

      <SugarRushTutorial open={tutorialOpen} onClose={() => setTutorialOpen(false)} />

      {leaderboardOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 px-6" onClick={() => setLeaderboardOpen(false)}>
          <div
            className="w-full max-w-xs rounded-[26px] border-4 border-white/70 p-5"
            style={{ background: "linear-gradient(165deg, #3a1f5c, #2a1447)", boxShadow: "0 18px 40px rgba(0,0,0,.55)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="text-lg font-black text-white">Leaderboard</p>
              <button type="button" onClick={() => setLeaderboardOpen(false)} aria-label="Close" className="rounded-full bg-white/10 p-1.5 text-white active:scale-95">
                <X className="h-4 w-4" />
              </button>
            </div>
            {!leaders ? (
              <p className="py-6 text-center text-xs text-white/60">Loading…</p>
            ) : leaders.length === 0 ? (
              <p className="py-6 text-center text-xs text-white/60">No runs yet — be the first!</p>
            ) : (
              <div className="max-h-[50vh] space-y-1.5 overflow-y-auto">
                {leaders.map((row, i) => (
                  <div
                    key={row.user_id}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2 ${row.user_id === user?.id ? "bg-white/15" : "bg-white/5"}`}
                  >
                    <span className="w-5 text-xs font-black text-yellow-200">{i + 1}</span>
                    <span className="flex-1 truncate text-xs font-bold text-white">{row.name}</span>
                    <span className="text-xs font-black tabular-nums text-white">{row.score.toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {settingsOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 px-6" onClick={() => setSettingsOpen(false)}>
          <div
            className="w-full max-w-xs rounded-[26px] border-4 border-white/70 p-5"
            style={{ background: "linear-gradient(165deg, #3a1f5c, #2a1447)", boxShadow: "0 18px 40px rgba(0,0,0,.55)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="text-lg font-black text-white">Settings</p>
              <button type="button" onClick={() => setSettingsOpen(false)} aria-label="Close" className="rounded-full bg-white/10 p-1.5 text-white active:scale-95">
                <X className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={toggleMute}
              className="mb-4 flex w-full items-center justify-between rounded-2xl bg-white/10 px-4 py-3"
            >
              <span className="flex items-center gap-2 text-sm font-bold text-white">
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />} Mute
              </span>
              <span className={`h-6 w-11 rounded-full p-0.5 transition ${muted ? "bg-white/20" : "bg-emerald-400"}`}>
                <span className={`block h-5 w-5 rounded-full bg-white transition ${muted ? "translate-x-0" : "translate-x-5"}`} />
              </span>
            </button>

            <div className="mb-4 space-y-2">
              <label className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-white/80">
                <Music className="h-3.5 w-3.5" /> Music
              </label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={musicVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setMusicVol(v);
                  sugarRushSfx.setMusicVolume(v);
                }}
                className="w-full accent-pink-400"
              />
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-white/80">
                <Volume2 className="h-3.5 w-3.5" /> Sound Effects
              </label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sfxVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setSfxVol(v);
                  sugarRushSfx.setSfxVolume(v);
                  sugarRushSfx.pop(1);
                }}
                className="w-full accent-yellow-300"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
