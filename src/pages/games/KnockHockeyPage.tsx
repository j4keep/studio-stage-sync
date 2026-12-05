import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import GameIntro from "@/components/games/GameIntro";
import { useGameRecord } from "@/components/games/GameQuickActions";
import PendingChallengeGate from "@/components/games/PendingChallengeGate";
import WaitingForOpponentGate from "@/components/games/WaitingForOpponentGate";
import GameLiveDock from "@/components/games/live/GameLiveDock";
import GameResultCard from "@/components/games/pro/GameResultCard";
import OpponentPickerSheet from "@/components/games/OpponentPickerSheet";
import KnockHockeyRink from "@/components/games/knock-hockey/KnockHockeyRink";
import { knockHockeySfx } from "@/lib/knock-hockey-sfx";
import { useTurnGame } from "@/hooks/use-turn-game";
import { KnockHockeyState, RoundResult, Seat, applyRoundResult, initialKnockHockey } from "@/lib/knock-hockey-run";
import { bumpStats, createMultiplayerGame, createSoloGame, endGame, recordMove, updateGameState } from "@/lib/games";
import { gameRoute } from "@/lib/game-routes";

const HOW_TO_PLAY = [
  "On your round: drag your blue paddle anywhere on your half of the table — it follows your finger directly. Knock the puck into the goal, aiming for the corners past the goalie.",
  "Against the computer, drag the red goalie to defend on its round. In friend matches, players take separate timed shooting rounds.",
  "Every goal is worth 1 point. Score 3 in a row and you're 'On Fire' — goals are worth 2 points until you miss.",
  "You've got 20 seconds per round to score as many as you can. 3 rounds each, alternating with your opponent — highest total score wins.",
];

export default function KnockHockeyPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { game, setGame, loading, refresh, me, opponent, opponentName, opponentAvatar } = useTurnGame(id, user?.id);
  const statsWritten = useRef<string | null>(null);
  const submittedRound = useRef<string | null>(null);
  const [savingRound, setSavingRound] = useState(false);

  const [seated, setSeated] = useState(false);
  const [picker, setPicker] = useState(false);
  const [muted, setMuted] = useState(knockHockeySfx.muted);
  const [myName, setMyName] = useState("You");
  const [myAvatar, setMyAvatar] = useState<string | null>(null);

  const run: KnockHockeyState = (game?.game_state?.knockHockey as KnockHockeyState) || initialKnockHockey();
  const moveNumber: number = game?.game_state?.moveNumber ?? 0;
  const mySeat: Seat = ((me?.seat ?? 1) === 1 ? 0 : 1) as Seat;
  const oppSeat: Seat = mySeat === 0 ? 1 : 0;
  const finished = run.phase === "over";
  // Keep existing in-progress shootouts compatible. New solo games use continuous play.
  const continuous = game?.mode === "solo" && (moveNumber === 0 || game.game_state?.hockeyMode === "continuous");
  const myTurn = !!me && game?.status === "active" && !finished && run.possession === mySeat && (game.mode === "solo" || game.current_turn_user_id === user?.id);
  const computersTurn = !!me && game?.status === "active" && game.mode === "solo" && !finished && run.possession === oppSeat;

  const { stats, matchups } = useGameRecord("knock_hockey", user?.id, finished);

  useEffect(() => {
    if (!user?.id) return;
    void (supabase as any)
      .from("profiles")
      .select("display_name, avatar_url")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }: any) => {
        setMyAvatar(data?.avatar_url || null);
        setMyName(data?.display_name || "You");
      });
  }, [user?.id]);

  useEffect(() => {
    if (!game || !user || !finished || statsWritten.current === game.id) return;
    if (game.status === "completed") {
      statsWritten.current = game.id;
      return;
    }
    statsWritten.current = game.id;
    const draw = run.winnerSeat === null;
    const iWon = run.winnerSeat === mySeat;
    if (iWon) knockHockeySfx.win();
    const outcome = draw ? "draw" : iWon ? "win" : "loss";
    void (async () => {
      await updateGameState(game.id, {
        status: "completed",
        is_draw: draw,
        winner_user_id: draw ? null : iWon ? user.id : (opponent?.user_id ?? null),
        finished_at: new Date().toISOString(),
      });
      await bumpStats(user.id, "knock_hockey", outcome);
      await refresh();
    })();
  }, [finished, game?.id, game?.status]);

  const finishRound = async (seat: Seat, result: RoundResult) => {
    if (!game || !user || !me || game.status !== "active" || finished || seat !== run.possession || (!myTurn && !computersTurn)) return;
    const key = game.id + ":" + moveNumber;
    if (submittedRound.current === key) return;
    submittedRound.current = key;
    setSavingRound(true);
    const next = applyRoundResult(run, seat, result);
    const n = moveNumber + 1;
    const nextTurnUserId = game.mode === "solo" ? user.id : next.possession === mySeat ? user.id : (opponent?.user_id ?? null);
    try {
      const { data, error } = await (supabase as any).from("games").update({
        game_state: { knockHockey: next, moveNumber: n },
        current_turn_user_id: nextTurnUserId,
      }).eq("id", game.id).eq("status", "active").eq("current_turn_user_id", user.id)
        .eq("game_state->>moveNumber", String(moveNumber)).select("*").maybeSingle();
      if (error || !data) throw new Error(error?.message || "Round changed on another device.");
      setGame(data);
      await recordMove(game.id, seat === mySeat ? user.id : null, n, { result, seat });
      await refresh();
    } catch (error) {
      toast({ title: "Could not save round", description: "Returning to the latest saved match state.", variant: "destructive" });
      await refresh().catch(() => {});
      submittedRound.current = null;
      setSeated(false);
    } finally { setSavingRound(false); }
  };

  const finishMatch = async (scores: [number, number]) => {
    if (!game || !user || !me || !continuous || finished || game.status !== "active") return;
    if (!scores.every(n => Number.isInteger(n) && n >= 0 && n <= 7) || Math.max(...scores) !== 7 || scores[0] === scores[1]) return;
    const key = game.id + ":" + moveNumber;
    if (submittedRound.current === key) return;
    submittedRound.current = key;
    setSavingRound(true);
    const next: KnockHockeyState = {
      ...run, scores, goals: scores, phase: "over", winnerSeat: scores[0] > scores[1] ? mySeat : oppSeat,
      roundNumber: run.roundNumber + 1,
    };
    // Solo games normally seat the human first; persist scores in seat order.
    if (mySeat === 1) { next.scores = [scores[1], scores[0]]; next.goals = [...next.scores]; }
    try {
      const { data, error } = await (supabase as any).from("games").update({
        game_state: { ...game.game_state, hockeyMode: "continuous", knockHockey: next, moveNumber: moveNumber + 1 },
        current_turn_user_id: user.id,
      }).eq("id", game.id).eq("status", "active").eq("current_turn_user_id", user.id)
        .eq("game_state->>moveNumber", String(moveNumber)).select("*").maybeSingle();
      if (error || !data) throw new Error(error?.message || "Match changed on another device.");
      setGame(data);
      await refresh();
    } catch {
      submittedRound.current = null;
      toast({ title: "Could not save match", description: "Please reconnect and try again.", variant: "destructive" });
      setSeated(false);
      await refresh().catch(() => {});
    } finally { setSavingRound(false); }
  };

  const rematch = async () => {
    if (!user || !game) return;
    try {
      const state = { knockHockey: initialKnockHockey(), moveNumber: 0 };
      const g =
        game.mode === "solo"
          ? await createSoloGame("knock_hockey", user.id, state)
          : opponent?.user_id
            ? await createMultiplayerGame("knock_hockey", user.id, opponent.user_id, state)
            : null;
      if (g) {
        statsWritten.current = null;
        navigate(gameRoute("knock_hockey", g.id), { replace: true });
      }
    } catch (e: any) {
      toast({ title: "Could not start a rematch", description: e.message, variant: "destructive" });
    }
  };

  const challengeOther = async (opponentId: string, name: string) => {
    if (!user) return;
    try {
      const g = await createMultiplayerGame("knock_hockey", user.id, opponentId, { knockHockey: initialKnockHockey(), moveNumber: 0 });
      toast({ title: `Challenge sent to ${name}` });
      navigate(gameRoute("knock_hockey", g.id), { replace: true });
    } catch (e: any) {
      toast({ title: "Could not send the challenge", description: e.message, variant: "destructive" });
    }
  };

  const shareResult = async () => {
    const draw = run.winnerSeat === null;
    const iWon = run.winnerSeat === mySeat;
    const text = `I just ${draw ? "tied" : iWon ? "won" : "lost"} a game of Knock Hockey on YAJ 🏒`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast({ title: "Result copied" });
      }
    } catch {
      /* cancelled */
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

  const oppLabel = game.mode === "solo" ? "Computer" : opponentName;
  const draw = finished && run.winnerSeat === null;
  const iWon = finished && run.winnerSeat === mySeat;
  const outcome: "win" | "loss" | "draw" = draw ? "draw" : iWon ? "win" : "loss";

  const myRoundNumber = run.roundsPlayed[mySeat] + 1;
  const oppRoundNumber = run.roundsPlayed[oppSeat] + 1;
  const roundLabel = myTurn
    ? `Your round — ${Math.min(myRoundNumber, run.maxRounds)} of ${run.maxRounds}`
    : `${oppLabel}'s round — ${Math.min(oppRoundNumber, run.maxRounds)} of ${run.maxRounds}`;

  const resultTitle = draw ? "Ends in a tie" : iWon ? "You win!" : `${oppLabel} wins`;
  const resultDetail = finished
    ? `Final score — you ${run.scores[mySeat]} · ${oppLabel} ${run.scores[oppSeat]}  •  Goals ${run.goals[mySeat]}-${run.goals[oppSeat]}`
    : undefined;

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    knockHockeySfx.setMuted(next);
  };

  const quitGame = () => {
    void (async () => {
      await endGame(game.id);
      navigate("/games");
    })();
  };

  return (
    <div className="fixed inset-0 z-[100] overflow-hidden bg-black">
      <div className="relative h-full w-full">
        {seated && !finished && !savingRound && (myTurn || computersTurn) && (
          <KnockHockeyRink
            key={`${game.id}-${run.possession}-${run.roundNumber}`}
            active
            auto={!myTurn}
            continuous={continuous}
            onMatchComplete={scores => void finishMatch(scores)}
            roundLabel={continuous ? "Live match · first to 7" : roundLabel}
            myScore={run.scores[mySeat]}
            oppScore={run.scores[oppSeat]}
            muted={muted}
            onToggleMute={toggleMute}
            onBack={() => navigate("/games")}
            onQuit={quitGame}
            howToPlay={continuous ? ["Drag the blue paddle across your half to attack and defend at the same time.", "Score in the red goal and protect your blue goal.", "Each goal is worth one point. First to seven wins."] : HOW_TO_PLAY}
            onComplete={(result) => void finishRound(run.possession, result)}
          />
        )}

        {savingRound && <div role="status" className="absolute inset-0 flex items-center justify-center bg-slate-950 text-white"><Loader2 className="mr-2 h-5 w-5 animate-spin"/> Saving round…</div>}
        {seated && !finished && !savingRound && !myTurn && !computersTurn && (
          <KnockHockeyRink
            active={false}
            roundLabel={roundLabel}
            myScore={run.scores[mySeat]}
            oppScore={run.scores[oppSeat]}
            muted={muted}
            onToggleMute={toggleMute}
            onBack={() => navigate("/games")}
            onQuit={quitGame}
            howToPlay={HOW_TO_PLAY}
            onComplete={() => {}}
          />
        )}

        <PendingChallengeGate
          gameId={game.id}
          userId={user?.id}
          waiting={game.status === "waiting" && game.host_user_id !== user?.id}
          challengerName={opponentName}
          onAccepted={refresh}
        />

        <WaitingForOpponentGate
          show={game.mode === "multiplayer" && game.status === "waiting" && game.host_user_id === user?.id}
          opponentName={opponentName}
          onCancel={quitGame}
        />

        <GameLiveDock
          gameId={game.id}
          userId={user?.id}
          isPlayer={!!me}
          isLive={Boolean((game as any).is_live)}
          hasHumanOpponent={game.mode === "multiplayer" && !!opponent?.user_id}
          placement="rail"
          onChanged={refresh}
        />

        <GameIntro
          muted={muted}
          onToggleMute={toggleMute}
          open={!seated && !finished && game.status === "active"}
          title="Knock Hockey"
          subtitle={continuous ? "Live air hockey — first to 7 wins" : game.mode === "solo" ? "Attack and defend — solo vs Computer" : `Timed shootout — you vs ${opponentName}`}
          me={{ name: myName, avatarUrl: myAvatar }}
          them={{ name: oppLabel, avatarUrl: game.mode === "solo" ? null : opponentAvatar, isComputer: game.mode === "solo" }}
          stats={stats}
          matchups={matchups}
          onStart={() => {
            setSeated(true);
            void knockHockeySfx.prime();
          }}
          onBack={() => navigate("/games")}
          onPlaySolo={() => {
            if (game.mode === "solo" && game.status === "active") {
              setSeated(true);
              void knockHockeySfx.prime();
              return;
            }
            void (async () => {
              if (!user) return;
              try {
                const g = await createSoloGame("knock_hockey", user.id, { knockHockey: initialKnockHockey(), moveNumber: 0 });
                statsWritten.current = null;
                navigate(gameRoute("knock_hockey", g.id), { replace: true });
              } catch (e: any) {
                toast({ title: "Could not start a solo game", description: e.message, variant: "destructive" });
              }
            })();
          }}
          onQuickMatch={() => setPicker(true)}
        />
      </div>

      <GameResultCard
        open={finished}
        outcome={outcome}
        title={resultTitle}
        detail={resultDetail}
        onRematch={rematch}
        onChallenge={() => setPicker(true)}
        onShare={shareResult}
      />

      <OpponentPickerSheet
        open={picker}
        onClose={() => setPicker(false)}
        onPick={(p) => {
          setPicker(false);
          void challengeOther(p.user_id, p.display_name || "your opponent");
        }}
        title="Challenge to Knock Hockey"
      />
    </div>
  );
}
