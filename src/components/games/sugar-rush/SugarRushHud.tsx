import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Heart, LogOut, Pause, Volume2, VolumeX } from "lucide-react";
import GameMenu from "@/components/games/GameMenu";
import { confirmQuitGame } from "@/components/games/QuitGameButton";
import { MAX_HEARTS, SugarRushMazeState, playerWorldPos, cavityWorldPos, RUSH_DURATION } from "@/lib/sugar-rush-maze";
import { SUGAR_STAGES } from "@/lib/sugar-rush-map";
import "./sugar-rush.css";

type Props = {
  st: SugarRushMazeState;
  best: number | null;
  muted: boolean;
  onToggleMute: () => void;
  onPause: () => void;
  onBack: () => void;
  onQuit?: () => void;
};

/** Compact HUD: never reserves a bar across the maze. Objective text appears briefly as a
 * toast and then gets completely out of the player's way. */
export default function SugarRushHud({ st, best, muted, onToggleMute, onPause, onBack, onQuit }: Props) {
  const [objectiveToast, setObjectiveToast] = useState<string | null>(null);
  const lastProgressRef = useRef(-1);
  const lastUnlockedRef = useRef(false);
  const initialShownRef = useRef(false);

  useEffect(() => {
    let timer: number | undefined;

    if (!initialShownRef.current) {
      initialShownRef.current = true;
      setObjectiveToast(st.objectiveLabel);
      timer = window.setTimeout(() => setObjectiveToast(null), 2300);
    } else if (st.exitUnlocked && !lastUnlockedRef.current) {
      setObjectiveToast("Exit unlocked — reach the gate!");
      timer = window.setTimeout(() => setObjectiveToast(null), 2200);
    } else if (
      !st.exitUnlocked &&
      st.objectiveProgress > lastProgressRef.current &&
      lastProgressRef.current >= 0
    ) {
      setObjectiveToast(`${st.objectiveProgress}/${st.objectiveTarget} complete`);
      timer = window.setTimeout(() => setObjectiveToast(null), 950);
    }

    lastProgressRef.current = st.objectiveProgress;
    lastUnlockedRef.current = st.exitUnlocked;
    return () => { if (timer) window.clearTimeout(timer); };
  }, [st.exitUnlocked, st.objectiveLabel, st.objectiveProgress, st.objectiveTarget, st.stage]);

  const player = playerWorldPos(st);
  const enemy = cavityWorldPos(st);
  const size = st.map.cellSize;
  const meter = Math.max(0,Math.min(100,st.rushActive ? st.rushTimeLeft / RUSH_DURATION * 100 : st.sugarMeter));
  const [mapOpen,setMapOpen] = useState(false);
  return (
    <>
      {/* Only tiny corner controls remain persistent. Nothing stretches across the maze. */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between px-2.5"
        style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
      >
        <div className="flex items-center gap-1.5">
          <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/15 bg-[#130b24]/72 px-2 py-1.5 shadow-lg backdrop-blur-sm">
            {Array.from({ length: MAX_HEARTS }, (_, i) => (
              <Heart key={i} className={`h-3.5 w-3.5 ${i < st.hearts ? "text-rose-400" : "text-white/20"}`} fill={i < st.hearts ? "currentColor" : "none"} />
            ))}
          </div>
          <div className="pointer-events-auto">
            <GameMenu
              align="left"
              triggerClassName="flex items-center rounded-full border border-white/15 bg-[#130b24]/72 px-2.5 py-2 text-white shadow-lg backdrop-blur-sm active:scale-95"
              actions={[
                { key: "pause", label: "Pause", icon: Pause, onClick: onPause },
                { key: "mute", label: muted ? "Unmute" : "Mute", icon: muted ? VolumeX : Volume2, onClick: onToggleMute, active: muted },
                { key: "back", label: "Leave Candy City", icon: ArrowLeft, onClick: onBack },
                ...(onQuit ? [{ key: "quit", label: "Quit Game", icon: LogOut, onClick: () => confirmQuitGame(onQuit), destructive: true }] : []),
              ]}
            />
          </div>
        </div>

        <div className="absolute left-1/2 top-[max(.5rem,env(safe-area-inset-top))] hidden -translate-x-1/2 rounded-xl border border-white/15 bg-[#251733]/90 px-3 py-1.5 text-center landscape:block">
          <p className="text-[10px] font-black tracking-wide text-white">STAGE {st.stage} · {SUGAR_STAGES[st.stage-1]?.toUpperCase()}</p>
          <p className="text-[9px] font-bold text-amber-200">{st.exitUnlocked ? "Reach the exit" : `Frosting gems ${st.objectiveProgress}/${st.objectiveTarget}`}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="rounded-full border border-white/15 bg-[#130b24]/72 px-2.5 py-1.5 text-right shadow-lg backdrop-blur-sm">
            <p className="text-[11px] font-black tabular-nums text-white">{st.score.toLocaleString()}</p>
            {best ? <p className="text-[7px] font-bold uppercase tracking-wide text-white/45">Best {best.toLocaleString()}</p> : null}
          </div>
          <div className={`rounded-full border px-2.5 py-1.5 text-[9px] font-black uppercase tracking-wide shadow-lg backdrop-blur-sm ${st.rushActive ? "border-yellow-300/50 bg-yellow-400/25 text-yellow-100" : "border-pink-300/20 bg-[#130b24]/72 text-pink-100"}`}>
            {st.rushActive ? `Rush ${Math.ceil(st.rushTimeLeft)}s` : `Sugar ${Math.round(st.sugarMeter)}%`}
            <div className="mt-1 h-1.5 w-14 overflow-hidden rounded-full bg-black/40"><div className="h-full rounded-full bg-gradient-to-r from-pink-500 via-violet-400 to-cyan-300" style={{width:`${meter}%`}}/></div>
          </div>
        </div>
      </div>

      <div className="absolute bottom-[max(.5rem,env(safe-area-inset-bottom))] right-[max(.5rem,env(safe-area-inset-right))] z-20 flex flex-col items-end gap-1">
        {mapOpen && <div className="rounded-xl border border-white/20 bg-[#211135]/95 p-2 shadow-xl"><svg role="img" aria-label="Maze map: blue player, red enemy, green exit" viewBox={`0 0 ${st.map.cols*10} ${st.map.rows*10}`} className="h-[min(27dvh,140px)] w-auto max-w-[140px]">
          <rect width={st.map.cols*10} height={st.map.rows*10} fill="#462853" rx="2"/>
          {st.map.cells.map((cell,i)=>{const x=(i%st.map.cols)*10,y=Math.floor(i/st.map.cols)*10;return <path key={i} d={`${!cell.open.n?`M${x} ${y}h10`:""} ${!cell.open.w?`M${x} ${y}v10`:""} ${!cell.open.s?`M${x} ${y+10}h10`:""} ${!cell.open.e?`M${x+10} ${y}v10`:""}`} stroke="#e9b5d3" strokeWidth=".7" fill="none"/>;})}
          <rect x={st.map.exit.c*10+2} y={st.map.exit.r*10+2} width="6" height="6" rx="1" fill={st.exitUnlocked?"#55f0a0":"#b5adbd"}/>
          {st.map.collectibles.filter(c=>c.kind==="frostingGem"&&!st.taken[c.id]).map(c=><rect key={c.id} x={c.c*10+3} y={c.r*10+3} width="4" height="4" fill="#fbe27d"/>)}
          <circle cx={enemy.x/size*10} cy={enemy.y/size*10} r="2.5" fill="#ff5475"/><circle cx={player.x/size*10} cy={player.y/size*10} r="3" fill="#36dfff" stroke="white" strokeWidth=".7"/>
        </svg><p className="mt-1 text-[8px] text-white/80">Blue: you · Gold: gems · Exit: square</p></div>}
        <button type="button" onClick={()=>setMapOpen(v=>!v)} aria-expanded={mapOpen} className="rounded-full border border-white/25 bg-[#211135]/95 px-3 py-2 text-xs font-bold text-white shadow-lg">{mapOpen?"Hide map":"Map"}</button>
      </div>
      {/* Objective is transient only; it never permanently blocks maze corridors. */}
      {objectiveToast && (
        <div className="pointer-events-none absolute inset-x-0 top-[13%] z-30 flex justify-center px-5">
          <div className="max-w-[78%] rounded-full border border-yellow-200/30 bg-[#211135]/88 px-4 py-2 text-center shadow-xl backdrop-blur-md">
            <p className="text-[10px] font-black uppercase tracking-[0.12em] text-yellow-100">{objectiveToast}</p>
          </div>
        </div>
      )}
    </>
  );
}
