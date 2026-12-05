import { useEffect, useRef, useState } from "react";
import { ArrowLeft, HelpCircle, LogOut, Volume2, VolumeX } from "lucide-react";
import GameMenu from "@/components/games/GameMenu";
import { confirmQuitGame } from "@/components/games/QuitGameButton";
import {
  BingoCard,
  MAX_DRAWS,
  RoundResult,
  generateCard,
  generateDrawSequence,
  hasBingo,
  markedGrid,
  pointsForDraws,
} from "@/lib/bingo-run";
import { bingoSfx } from "@/lib/bingo-sfx";

const COLUMN_LETTERS = ["B", "I", "N", "G", "O"];
const CALL_INTERVAL_MS = 2200;
const FINAL_CLAIM_MS = 5000;

function letterFor(n: number): string {
  if (n <= 15) return "B";
  if (n <= 30) return "I";
  if (n <= 45) return "N";
  if (n <= 60) return "G";
  return "O";
}

export default function BingoBoard({
  active,
  auto = false,
  race = false,
  onRaceComplete,
  skill = 0.65,
  myScore,
  oppScore,
  roundLabel,
  muted,
  onToggleMute,
  onBack,
  onQuit,
  howToPlay,
  onComplete,
}: {
  active: boolean;
  auto?: boolean;
  race?: boolean;
  onRaceComplete?: (winner: "player" | "computer" | "draw") => void;
  skill?: number;
  myScore: number;
  oppScore: number;
  roundLabel: string;
  muted: boolean;
  onToggleMute: () => void;
  onBack: () => void;
  onQuit?: () => void;
  howToPlay: string[];
  onComplete: (result: RoundResult) => void;
}) {
  const [help, setHelp] = useState(false);
  const [manual, setManual] = useState<number[]>([]);
  const [voice, setVoice] = useState(false);
  const voiceRef = useRef(false);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const manualRef = useRef(new Set<number>());
  const rivalCard = useRef<BingoCard>(generateCard());
  const [rivalMarked, setRivalMarked] = useState(1);
  const raceCompleteRef = useRef(onRaceComplete);
  raceCompleteRef.current = onRaceComplete;
  const [card, setCard] = useState<BingoCard>(() => generateCard());
  const [called, setCalled] = useState<number[]>([]);
  const [drawsUsed, setDrawsUsed] = useState(0);
  const [lineReady, setLineReady] = useState(false);
  const [ended, setEnded] = useState(false);
  const [resultBanner, setResultBanner] = useState<string | null>(null);

  const cardRef = useRef<BingoCard>(card);
  const sequenceRef = useRef<number[]>([]);
  const calledSetRef = useRef<Set<number>>(new Set());
  const drawIndexRef = useRef(0);
  const endedRef = useRef(false);
  const lineReadyRef = useRef(false);
  const autoClaimTimerRef = useRef<number | null>(null);
  const completionTimer = useRef<number | null>(null);
  const finalClaimTimer = useRef<number | null>(null);
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;

  useEffect(() => {
    if (!active) return;
    const freshCard = generateCard();
    cardRef.current = freshCard;
    setCard(freshCard);
    sequenceRef.current = generateDrawSequence();
    calledSetRef.current = new Set();
    drawIndexRef.current = 0;
    endedRef.current = false;
    lineReadyRef.current = false;
    manualRef.current = new Set();
    setManual([]);
    rivalCard.current = generateCard();
    setRivalMarked(1);
    setCalled([]);
    setDrawsUsed(0);
    setLineReady(false);
    setEnded(false);
    setResultBanner(null);

    const finish = (won: boolean) => {
      if (endedRef.current) return;
      endedRef.current = true;
      setEnded(true);
      const points = pointsForDraws(drawIndexRef.current, won);
      if (won) {
        bingoSfx.bingo();
        setResultBanner(auto ? "They call BINGO!" : "BINGO!");
      } else {
        bingoSfx.buzzer();
        setResultBanner("No bingo this round");
      }
      const result = { points, drawsUsed: drawIndexRef.current, won };
      completionTimer.current = window.setTimeout(() => {
        if (race) raceCompleteRef.current?.(won ? "player" : "draw");
        else completeRef.current(result);
      }, 1100);
    };

    const drawNext = () => {
      if (endedRef.current) return;
      if (drawIndexRef.current >= sequenceRef.current.length || drawIndexRef.current >= (race ? 75 : MAX_DRAWS)) {
        if (race) {
          if (finalClaimTimer.current === null) finalClaimTimer.current = window.setTimeout(() => finish(false), FINAL_CLAIM_MS);
          return;
        }
        if (!auto || lineReadyRef.current) {
          if (finalClaimTimer.current === null && !auto) {
            setResultBanner("Last chance to claim!");
            finalClaimTimer.current = window.setTimeout(() => finish(false), FINAL_CLAIM_MS);
          }
        } else finish(false);
        return;
      }
      const n = sequenceRef.current[drawIndexRef.current];
      drawIndexRef.current += 1;
      calledSetRef.current.add(n);
      setCalled((cur) => [...cur, n]);
      setDrawsUsed(drawIndexRef.current);
      bingoSfx.call();
      if (voiceRef.current && !mutedRef.current && typeof window.speechSynthesis !== "undefined") {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(`${letterFor(n)}, ${n}`);
        utterance.rate = 0.9;
        window.speechSynthesis.speak(utterance);
      }
      if (race) {
        const rival = markedGrid(rivalCard.current, calledSetRef.current);
        setRivalMarked(rival.flat().filter(Boolean).length);
        if (hasBingo(rival) && autoClaimTimerRef.current === null) {
          autoClaimTimerRef.current = window.setTimeout(() => {
            if (endedRef.current) return;
            endedRef.current = true; setEnded(true); setResultBanner("Computer calls BINGO!");
            completionTimer.current = window.setTimeout(() => raceCompleteRef.current?.("computer"), 1100);
          }, 1600);
        }
      }

      const onCard = cardRef.current.some((row) => row.includes(n));
      if (onCard) bingoSfx.mark();

      const marked = markedGrid(cardRef.current, auto ? calledSetRef.current : manualRef.current);
      const nowHasLine = hasBingo(marked);
      if (nowHasLine && !lineReadyRef.current) {
        lineReadyRef.current = true;
        setLineReady(true);
        if (auto) {
          bingoSfx.closeCall();
          const reactionDelay = 400 + (1 - skill) * 1800 + Math.random() * 400;
          autoClaimTimerRef.current = window.setTimeout(() => finish(true), reactionDelay);
        } else {
          bingoSfx.closeCall();
        }
      }
    };

    const timerId = window.setInterval(drawNext, CALL_INTERVAL_MS);
    return () => {
      window.clearInterval(timerId);
      if (autoClaimTimerRef.current !== null) window.clearTimeout(autoClaimTimerRef.current);
      if (completionTimer.current !== null) window.clearTimeout(completionTimer.current);
      if (finalClaimTimer.current !== null) window.clearTimeout(finalClaimTimer.current);
      autoClaimTimerRef.current = completionTimer.current = finalClaimTimer.current = null;
      if (voiceRef.current && typeof window.speechSynthesis !== "undefined") window.speechSynthesis.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, race]);

  const claimBingo = () => {
    if (auto || !lineReadyRef.current || endedRef.current) return;
    endedRef.current = true;
    setEnded(true);
    const points = pointsForDraws(drawIndexRef.current, true);
    bingoSfx.bingo();
    setResultBanner("BINGO!");
    if (finalClaimTimer.current !== null) window.clearTimeout(finalClaimTimer.current);
    const result = { points, drawsUsed: drawIndexRef.current, won: true };
    completionTimer.current = window.setTimeout(() => {
      if (race) raceCompleteRef.current?.("player"); else completeRef.current(result);
    }, 1100);
  };

  const markNumber = (n: number) => {
    if (!active || auto || endedRef.current || !n || !calledSetRef.current.has(n) || manualRef.current.has(n)) return;
    manualRef.current.add(n);
    setManual(Array.from(manualRef.current));
    bingoSfx.mark();
    const ready = hasBingo(markedGrid(cardRef.current, manualRef.current));
    lineReadyRef.current = ready; setLineReady(ready);
  };

  if (!active) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[hsl(270,45%,8%)] text-white">
        <p className="text-sm font-black uppercase tracking-wide text-white/60">{roundLabel}</p>
        <p className="text-xs text-white/40">Waiting for the other round to finish…</p>
      </div>
    );
  }

  const calledSet = new Set(called);
  const marked = markedGrid(card, auto ? calledSet : new Set(manual));
  const currentNumber = called[called.length - 1] ?? null;
  const recent = called.slice(-6, -1).reverse();
  const winningCells = new Set<string>();
  if (lineReady) {
    const lines = [...Array.from({length:5},(_,i)=>Array.from({length:5},(_,j)=>[i,j])), ...Array.from({length:5},(_,i)=>Array.from({length:5},(_,j)=>[j,i])), Array.from({length:5},(_,i)=>[i,i]), Array.from({length:5},(_,i)=>[i,4-i])];
    for (const line of lines) if (line.every(([r,c])=>marked[r][c])) for (const [r,c] of line) winningCells.add(`${r}-${c}`);
  }

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: "linear-gradient(180deg, hsl(270 45% 16%) 0%, hsl(268 45% 9%) 45%, hsl(266 45% 6%) 100%)" }}
    >
      <style>{`
        @keyframes bg-pop { 0% { transform: scale(0.5); opacity: 0; } 55% { transform: scale(1.12); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }
        @keyframes bg-mark { 0% { transform: scale(0.6); opacity: 0; } 60% { transform: scale(1.15); } 100% { transform: scale(1); opacity: 1; } }
        @keyframes bg-glow { 0%, 100% { box-shadow: 0 0 8px rgba(240,216,76,0.5); } 50% { box-shadow: 0 0 22px rgba(240,216,76,0.95); } }
        .bg-pop { animation: bg-pop 0.35s cubic-bezier(0.16,1,0.3,1) both; }
        .bg-mark { animation: bg-mark 0.3s cubic-bezier(0.16,1,0.3,1) both; }
        .bg-glow { animation: bg-glow 1s ease-in-out infinite; }
      `}</style>

      <div
        className="flex h-full w-full flex-col items-center gap-3 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        style={{ paddingTop: "calc(5.5rem + env(safe-area-inset-top))" }}
      >
        {/* Caller display */}
        <div className="flex shrink-0 flex-col items-center gap-1.5">
          <span className="text-[9px] font-black uppercase tracking-widest text-white/40">Now Calling</span>
          {currentNumber !== null ? (
            <div
              key={currentNumber}
              className="bg-pop flex h-[clamp(64px,15dvh,112px)] w-[clamp(64px,15dvh,112px)] flex-col items-center justify-center rounded-full border-4 border-[#f0d84c] bg-black/60 text-center"
              style={{ boxShadow: "0 0 30px rgba(240,216,76,0.55)" }}
            >
              <span className="text-xl font-black leading-none text-[#f0d84c]">{letterFor(currentNumber)}</span>
              <span className="text-4xl font-black leading-none text-white">{currentNumber}</span>
            </div>
          ) : (
            <div className="flex h-[clamp(64px,15dvh,112px)] w-[clamp(64px,15dvh,112px)] items-center justify-center rounded-full border-4 border-white/20 bg-black/40">
              <span className="text-xs font-bold text-white/40">Get ready…</span>
            </div>
          )}
          <div className="flex gap-1.5">
            {recent.map((n) => (
              <span key={n} className="rounded-full bg-black/40 px-1.5 py-0.5 text-[9px] font-bold text-white/50">
                {letterFor(n)}{n}
              </span>
            ))}
          </div>
        </div>

        <div className="flex w-full max-w-[340px] items-center justify-between gap-2 text-xs text-white/75"><span>{race ? `Computer: ${rivalMarked}/25 marked` : auto ? "Opponent card" : "Tap called numbers to mark"}</span><button type="button" aria-pressed={voice} onClick={()=>{const next=!voice;voiceRef.current=next;setVoice(next);if(!next && typeof window.speechSynthesis!=="undefined")window.speechSynthesis.cancel();}} className="rounded-full border border-white/20 px-3 py-1">Voice {voice?"on":"off"}</button></div>
        {/* Card */}
        <div className="grid w-full max-w-[min(340px,calc(100dvh*0.48))] shrink-0 grid-cols-5 gap-1.5">
          {COLUMN_LETTERS.map((l) => (
            <div key={l} className="flex items-center justify-center py-1 text-lg font-black text-[#f0d84c]">
              {l}
            </div>
          ))}
          {card.map((row, r) =>
            row.map((n, c) => {
              const isMarked = marked[r][c];
              const isFree = r === 2 && c === 2;
              return (
                <button type="button" disabled={auto || isFree || ended || isMarked || !calledSet.has(n)} aria-pressed={isMarked} onClick={()=>markNumber(n)}
                  key={`${r}-${c}`}
                  className={`flex aspect-square items-center justify-center rounded-lg border text-base font-black ${isMarked ? "bg-mark" : ""}`}
                  style={{
                    background: isMarked ? "linear-gradient(160deg, #f0d84c, #c9962e)" : "rgba(255,255,255,0.06)",
                    borderColor: winningCells.has(`${r}-${c}`) ? "#86efac" : isMarked ? "#a8791f" : calledSet.has(n) ? "#e7c65b" : "rgba(255,255,255,0.15)",
                    boxShadow: winningCells.has(`${r}-${c}`) ? "inset 0 0 0 2px #86efac" : undefined,
                    color: isMarked ? "#241a05" : "rgba(255,255,255,0.85)",
                  }}
                >
                  {isFree ? "★" : n}
                </button>
              );
            }),
          )}
        </div>

        {resultBanner && (
          <div className="pointer-events-none absolute inset-x-6 top-1/2 z-30 flex -translate-y-1/2 justify-center">
            <span
              className="rounded-2xl border-2 border-[#f0d84c] bg-black/85 px-6 py-3 text-2xl font-black uppercase tracking-widest text-[#f0d84c]"
              style={{ textShadow: "0 0 14px rgba(240,216,76,0.9)" }}
            >
              {resultBanner}
            </span>
          </div>
        )}

        {help ? (
          <ul className="absolute inset-x-6 top-24 z-30 space-y-1 rounded-xl bg-black/85 p-3 text-[11px] text-white/80 animate-fade-in">
            {howToPlay.map((line) => (
              <li key={line}>• {line}</li>
            ))}
          </ul>
        ) : null}

        {/* Bingo button */}
        {!auto && (
          <button
            type="button"
            onClick={claimBingo}
            disabled={!lineReady || ended}
            className={`w-full max-w-[340px] shrink-0 rounded-full py-3 text-lg font-black uppercase tracking-wide transition-transform active:scale-95 ${
              lineReady && !ended ? "bg-glow bg-[#f0d84c] text-black" : "bg-white/10 text-white/30"
            }`}
          >
            {lineReady ? "Claim BINGO!" : "Waiting for a line"}
          </button>
        )}
        {auto && (
          <p className="text-[10px] font-bold text-white/40">
            {lineReady ? "They've got a line…" : "Watching their card"}
          </p>
        )}
      </div>

      {/* Scoreboard HUD */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between px-2 pt-2">
        <div
          className="flex items-center rounded-2xl border-2 px-1 py-1"
          style={{ borderColor: "rgba(240,216,76,0.35)", background: "rgba(10,6,4,0.88)", boxShadow: "0 4px 14px rgba(0,0,0,0.5)" }}
        >
          <div className="flex flex-col items-center px-2.5">
            <span className="text-[8px] font-black uppercase tracking-wide text-blue-300">You</span>
            <span className="text-xl font-black leading-none text-blue-300" style={{ textShadow: "0 0 8px rgba(96,165,250,0.85)" }}>
              {myScore}
            </span>
          </div>
          <div className="flex flex-col items-center border-x border-white/15 px-3">
            <span className="font-mono text-[26px] font-black leading-none tabular-nums text-red-500" style={{ textShadow: "0 0 10px rgba(239,68,68,0.9)" }}>
              {drawsUsed}
            </span>
            <span className="text-[7px] font-bold uppercase tracking-widest text-white/40">Calls</span>
          </div>
          <div className="flex flex-col items-center px-2.5">
            <span className="text-[8px] font-black uppercase tracking-wide text-red-300">Rival</span>
            <span className="text-xl font-black leading-none text-red-300" style={{ textShadow: "0 0 8px rgba(248,113,113,0.85)" }}>
              {oppScore}
            </span>
          </div>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          <GameMenu
            triggerClassName="flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1.5 text-white active:scale-95"
            actions={[
              { key: "help", label: "How to Play", icon: HelpCircle, onClick: () => setHelp((v) => !v) },
              { key: "mute", label: muted ? "Unmute" : "Mute", icon: muted ? VolumeX : Volume2, onClick: onToggleMute, active: muted },
              { key: "back", label: "Back to Games", icon: ArrowLeft, onClick: onBack },
              ...(onQuit ? [{ key: "quit", label: "Quit Game", icon: LogOut, onClick: () => confirmQuitGame(onQuit), destructive: true }] : []),
            ]}
          />
        </div>
      </div>
      <p className="pointer-events-none absolute inset-x-0 top-[4.1rem] z-30 text-center text-[11px] font-bold text-white/75">{roundLabel}</p>
    </div>
  );
}
