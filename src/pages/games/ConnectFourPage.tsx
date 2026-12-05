import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import GameShell from "@/components/games/GameShell";
import { useTurnGame } from "@/hooks/use-turn-game";
import {
  C4Board,
  C4_COLS,
  C4_EMPTY,
  c4ComputerMove,
  c4IsDraw,
  c4Winner,
  c4WinningLine,
  canDrop,
  drop,
} from "@/lib/connect-four";
import { bumpStats, createMultiplayerGame, createSoloGame, recordMove } from "@/lib/games";
import { gameRoute } from "@/lib/game-routes";
import GameLiveDock from "@/components/games/live/GameLiveDock";
import PendingChallengeGate from "@/components/games/PendingChallengeGate";

export default function ConnectFourPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { game, setGame, loading, refresh, me, opponent, opponentName, opponentAvatar } = useTurnGame(id, user?.id);
  const [invalidCol, setInvalidCol] = useState<number | null>(null);
  const prevBoard = useRef<C4Board | null>(null);
  const written = useRef<string | null>(null);
  const busyRef = useRef(false);
  const [busy,setBusy] = useState(false);

  const board: C4Board = (game?.game_state?.board as C4Board) || C4_EMPTY;
  const moveNumber: number = game?.game_state?.moveNumber ?? 0;
  const seriesRound: number = game?.game_state?.seriesRound ?? 1;
  const seriesWins: { R: number; Y: number } = game?.game_state?.seriesWins || { R: 0, Y: 0 };
  const seriesDraws: number = game?.game_state?.seriesDraws ?? 0;
  const myMark: "R" | "Y" = (me?.seat ?? 1) === 1 ? "R" : "Y";
  const oppMark: "R" | "Y" = myMark === "R" ? "Y" : "R";
  const line = c4WinningLine(board);
  const w = c4Winner(board);
  const draw = c4IsDraw(board);
  const roundFinished = Boolean(w) || draw;
  const finished = roundFinished && seriesRound >= 3;
  const finalCounted = game?.status === "completed" || game?.game_state?.seriesFinalCounted === true;
  const projectedWins = {
    R: seriesWins.R + (!finalCounted && w === "R" ? 1 : 0),
    Y: seriesWins.Y + (!finalCounted && w === "Y" ? 1 : 0),
  };
  const mySeriesWins = projectedWins[myMark];
  const oppSeriesWins = projectedWins[oppMark];
  const seriesDraw = finished && mySeriesWins === oppSeriesWins;
  const iWonSeries = finished && mySeriesWins > oppSeriesWins;
  const myTurn = !!me && !busy && game?.id === id && game?.status === "active" && game.current_turn_user_id === user?.id && !roundFinished;

  // Indices added since the last render get the drop animation.
  const fresh = useMemo(() => {
    const before = prevBoard.current;
    const changed = new Set<number>();
    if (before) board.forEach((c, i) => { if (c && before[i] !== c) changed.add(i); });
    prevBoard.current = board;
    return changed;
  }, [board]);



  useEffect(() => {
    if (!game || !user || !me || !finished || game.status !== "active" || written.current === game.id || busy) return;
    written.current = game.id;
    const outcome = seriesDraw ? "draw" : iWonSeries ? "win" : "loss";
    void (async () => {
      try {
        const now = new Date().toISOString();
        const {data,error} = await (supabase as any).from("games").update({
          status:"completed", is_draw:seriesDraw, winner_user_id:seriesDraw ? null : iWonSeries ? user.id : opponent?.user_id ?? null,
          finished_at:now, is_live:false, live_ended_at:now,
          game_state:{...game.game_state,seriesRound:3,seriesWins:projectedWins,seriesDraws:seriesDraws+(draw?1:0),seriesFinalCounted:true}
        }).eq("id",game.id).eq("status","active").eq("game_state->>moveNumber",String(moveNumber)).select("*").maybeSingle();
        if(error) throw error;
        if(data) {setGame(data);await bumpStats(user.id,"connect_four",outcome);}
        await refresh();
      } catch(e:any) {toast({title:"Could not save match result",description:e.message,variant:"destructive"});await refresh();}
    })();
  }, [finished, game?.id, game?.status, mySeriesWins, oppSeriesWins, busy, me?.id]);

  const play = async (col: number) => {
    if (!game || !user || !myTurn || busyRef.current) return;
    if (!canDrop(board,col)) {
      setInvalidCol(col); window.setTimeout(()=>setInvalidCol(null),340);
      toast({title:"That column is full"}); return;
    }
    busyRef.current=true;setBusy(true);
    try {
      let next=drop(board,col,myMark) as C4Board;
      let n=moveNumber+1;
      let nextTurn=opponent?.user_id ?? null;
      const moves=[{userId:user.id as string|null,number:n,col,mark:myMark}];
      if(game.mode==="solo" && !c4Winner(next) && !c4IsDraw(next)) {
        const cpuCol=c4ComputerMove(next,oppMark);
        if(cpuCol>=0){next=drop(next,cpuCol,oppMark) as C4Board;moves.push({userId:null,number:++n,col:cpuCol,mark:oppMark});}
        nextTurn=user.id;
      }
      const {data,error}=await (supabase as any).from("games").update({
        game_state:{...game.game_state,board:next,moveNumber:n},current_turn_user_id:nextTurn
      }).eq("id",game.id).eq("status","active").eq("current_turn_user_id",user.id).eq("game_state->>moveNumber",String(moveNumber)).select("*").maybeSingle();
      if(error||!data)throw new Error(error?.message||"Board changed. Try again.");
      setGame(data);
      for(const m of moves){try{await recordMove(game.id,m.userId,m.number,{col:m.col,mark:m.mark});}catch{/* confirmed board remains authoritative */}}
      await refresh();
    }catch(e:any){toast({title:"Could not save move",description:e.message,variant:"destructive"});await refresh();}
    finally{busyRef.current=false;setBusy(false);}
  };

  const advanceRound = async () => {
    if(!game||!user||!me||game.id!==id||game.status!=="active"||!roundFinished||seriesRound>=3||busyRef.current)return;
    busyRef.current=true;setBusy(true);
    try{
      const nextRound=seriesRound+1;
      const starter:"R"|"Y"=nextRound%2===0?"Y":"R";
      let nextBoard:C4Board=[...C4_EMPTY];
      const n=moveNumber+1;
      let opening=-1;
      if(game.mode==="solo"&&starter===oppMark){opening=c4ComputerMove(nextBoard,oppMark);if(opening>=0)nextBoard=drop(nextBoard,opening,oppMark) as C4Board;}
      const nextTurn=game.mode==="solo"?user.id:starter===myMark?user.id:opponent?.user_id??null;
      const nextState={...game.game_state,board:nextBoard,moveNumber:n,seriesRound:nextRound,seriesWins:projectedWins,seriesDraws:seriesDraws+(draw?1:0),seriesFinalCounted:false};
      const {data,error}=await (supabase as any).from("games").update({game_state:nextState,current_turn_user_id:nextTurn}).eq("id",game.id).eq("status","active").eq("game_state->>moveNumber",String(moveNumber)).select("*").maybeSingle();
      if(error||!data)throw new Error(error?.message||"Round already advanced.");
      setGame(data);
      if(opening>=0){try{await recordMove(game.id,null,n,{col:opening,mark:oppMark});}catch{/* board saved */}}
      await refresh();
    }catch(e:any){toast({title:"Could not start round",description:e.message,variant:"destructive"});await refresh();}
    finally{busyRef.current=false;setBusy(false);}
  };

  const rematch = async () => {
    if (!user || !game) return;
    try {
      const state = { board: [...C4_EMPTY], moveNumber: 0, seriesRound: 1, seriesWins: { R: 0, Y: 0 }, seriesDraws: 0 };
      const g =
        game.mode === "solo"
          ? await createSoloGame("connect_four", user.id, state)
          : opponent?.user_id
            ? await createMultiplayerGame("connect_four", user.id, opponent.user_id, state)
            : null;
      if (g) navigate(gameRoute("connect_four", g.id), { replace: true });
    } catch (e: any) {
      toast({ title: "Could not start a rematch", description: e.message, variant: "destructive" });
    }
  };

  const challenge = async (opponentId: string, name: string) => {
    if (!user) return;
    try {
      const g = await createMultiplayerGame("connect_four", user.id, opponentId, {
        board: [...C4_EMPTY],
        moveNumber: 0,
        seriesRound: 1,
        seriesWins: { R: 0, Y: 0 },
        seriesDraws: 0,
      });
      toast({ title: `Challenge sent to ${name}` });
      navigate(gameRoute("connect_four", g.id), { replace: true });
    } catch (e: any) {
      toast({ title: "Could not send the challenge", description: e.message, variant: "destructive" });
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }
  if (!game) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 bg-background px-6 text-center">
        <p className="font-bold">This game is no longer available.</p>
        <button type="button" onClick={() => navigate("/games")} className="rounded-full bg-primary px-4 py-2 text-sm font-black text-primary-foreground">
          Back to Games
        </button>
      </div>
    );
  }

  const status = game.status === "waiting"
    ? `Waiting for ${opponentName} to accept`
    : game.status === "cancelled"
      ? "Challenge declined"
      : roundFinished && !finished
        ? `${draw ? "Round draw" : w === myMark ? "You won the round" : `${opponentName} won the round`} · Round ${seriesRound} of 3`
        : finished
          ? seriesDraw
            ? `Series draw · ${mySeriesWins}-${oppSeriesWins}`
            : iWonSeries
              ? `Series won · ${mySeriesWins}-${oppSeriesWins}`
              : `${opponentName} wins series · ${oppSeriesWins}-${mySeriesWins}`
          : `Round ${seriesRound} of 3 · ${myTurn ? "Your turn" : `${opponentName}'s turn`}`;

  const outcome = finished ? (seriesDraw ? "draw" : iWonSeries ? "win" : "loss") : undefined;

  return (
    <GameShell
      gameType="connect_four"
      gameId={game.id}
      waitingForOpponent={game.mode === "multiplayer" && game.status === "waiting" && game.host_user_id === user?.id}
      title="Connect Four"
      subtitle={game.mode === "solo" ? "Solo vs Computer" : `You vs ${opponentName}`}
      status={status}
      finished={finished}
      shareText={`I just ${seriesDraw ? "tied" : iWonSeries ? "won" : "lost"} a 3-round Connect Four match on YAJ 🔴🔵`}
      onRematch={rematch}
      onChallenge={challenge}
      me={{ name: "You", meta: myMark === "R" ? "Red discs" : "Yellow discs" }}
      them={{
        name: opponentName,
        avatarUrl: opponentAvatar,
        isComputer: opponent?.is_computer ?? game.mode === "solo",
        meta: myMark === "R" ? "Yellow discs" : "Red discs",
      }}
      myTurn={myTurn}
      outcome={outcome as any}
      resultTitle={seriesDraw ? "Series draw" : iWonSeries ? "You win the match!" : `${opponentName} wins the match`}
      resultDetail={`Three rounds complete · you ${mySeriesWins} — ${oppSeriesWins} ${opponentName}`}
    >
      <div className="mx-auto mb-3 flex max-w-[380px] items-center justify-center gap-2 text-[10px] font-black uppercase tracking-wider text-white/55">
        <span>Round {seriesRound}/3</span>
        <span>·</span>
        <span>Series {mySeriesWins}-{oppSeriesWins}</span>
      </div>
      <div
        className="mx-auto max-w-[380px] rounded-[28px] p-3"
        style={{
          background: "linear-gradient(165deg, hsl(214 80% 34%), hsl(222 78% 20%))",
          boxShadow: "0 26px 54px -22px rgba(0,0,0,0.85), inset 0 2px 0 rgba(255,255,255,0.16), inset 0 -6px 14px rgba(0,0,0,0.4)",
        }}
      >
        <div className="grid grid-cols-7 gap-1.5">
          {board.map((cell, i) => {
            const col = i % C4_COLS;
            const highlight = line?.includes(i);
            const dropping = fresh.has(i);
            return (
              <button
                key={i}
                type="button"
                aria-label={`Column ${col + 1}`}
                disabled={!myTurn}
                onClick={() => play(col)}
                className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-full transition ${
                  invalidCol === col ? "ttt-shake" : ""
                } ${myTurn && !cell ? "active:scale-95" : ""}`}
                style={{
                  background: "radial-gradient(circle at 50% 35%, rgba(0,0,0,0.55), rgba(0,0,0,0.28))",
                  boxShadow: "inset 0 3px 6px rgba(0,0,0,0.65), inset 0 -2px 0 rgba(255,255,255,0.08)",
                }}
              >
                {cell && (
                  <span
                    className={`block h-[86%] w-[86%] rounded-full ${dropping ? "c4-drop" : ""} ${highlight ? "win-glow" : ""}`}
                    style={{
                      background:
                        cell === "R"
                          ? "radial-gradient(circle at 35% 28%, #ff8b8b, #c31f2e 70%)"
                          : "radial-gradient(circle at 35% 28%, #ffeda1, #e0a410 70%)",
                      boxShadow: highlight
                        ? "inset 0 -3px 6px rgba(0,0,0,0.35), 0 0 0 2px rgba(247,226,160,0.9)"
                        : "inset 0 -3px 6px rgba(0,0,0,0.35), 0 2px 4px rgba(0,0,0,0.45)",
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
      {roundFinished && !finished ? (
        <div className="mx-auto mt-4 max-w-[380px] rounded-2xl border border-primary/25 bg-primary/10 p-4 text-center">
          <p className="text-sm font-black text-white">
            {draw ? `Round ${seriesRound} draw` : w === myMark ? `You won Round ${seriesRound}` : `${opponentName} won Round ${seriesRound}`}
          </p>
          <p className="mt-1 text-[11px] text-white/55">
            Series score {projectedWins[myMark]}-{projectedWins[oppMark]}
          </p>
          <button type="button" disabled={busy || game.status !== "active" || !me} onClick={() => void advanceRound()} className="mt-3 rounded-full bg-primary px-5 py-2.5 text-xs font-black text-primary-foreground active:scale-95">
            {busy ? "Saving…" : `Start Round ${seriesRound + 1}`}
          </button>
        </div>
      ) : (
        <p className="mt-3 text-center text-[11px] text-white/50">
          {busy ? "Saving move…" : finished ? "Match complete" : myTurn ? `You are ${myMark === "R" ? "red" : "yellow"} — tap a column to drop.` : "Waiting for opponent…"}
        </p>
      )}
      <PendingChallengeGate
        gameId={game.id}
        userId={user?.id}
        waiting={game.status === "waiting" && game.host_user_id !== user?.id}
        challengerName={opponentName}
        onAccepted={refresh}
      />
      <GameLiveDock
        gameId={game.id}
        userId={user?.id}
        isPlayer={!!me}
        isLive={Boolean((game as any).is_live)}
        hasHumanOpponent={game.mode === "multiplayer" && !!opponent?.user_id}
        onChanged={refresh}
      />

    </GameShell>
  );
}

