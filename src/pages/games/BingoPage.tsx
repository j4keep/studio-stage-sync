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
import BingoBoard from "@/components/games/bingo/BingoBoard";
import { bingoSfx } from "@/lib/bingo-sfx";
import { useTurnGame } from "@/hooks/use-turn-game";
import { BingoState, RoundResult, Seat, applyRoundResult, initialBingo, MAX_DRAWS, pointsForDraws } from "@/lib/bingo-run";
import { bumpStats, createMultiplayerGame, createSoloGame, endGame, recordMove, updateGameState } from "@/lib/games";
import { gameRoute } from "@/lib/game-routes";

const HOW_TO_PLAY = [
  "Tap matching numbers on your card after they are called. The center is free.",
  "The moment you complete a row, column, or diagonal, the glowing BINGO button lights up — tap it fast to claim the round.",
  "The fewer numbers called before you claim, the more points you score. Claim before the final grace period ends.",
  "3 rounds each, alternating with your opponent — highest total score wins.",
];

export default function BingoPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { game, setGame, loading, refresh, me, opponent, opponentName, opponentAvatar } = useTurnGame(id, user?.id);
  const statsWritten = useRef<string | null>(null);
  const submitted = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [seated, setSeated] = useState(false);
  const [picker, setPicker] = useState(false);
  const [muted, setMuted] = useState(bingoSfx.muted);
  const [myName, setMyName] = useState("You");
  const [myAvatar, setMyAvatar] = useState<string | null>(null);

  const run: BingoState = (game?.game_state?.bingo as BingoState) || initialBingo();
  const moveNumber: number = game?.game_state?.moveNumber ?? 0;
  const mySeat: Seat = ((me?.seat ?? 1) === 1 ? 0 : 1) as Seat;
  const oppSeat: Seat = mySeat === 0 ? 1 : 0;
  const finished = run.phase === "over";
  const race = game?.mode === "solo" && (moveNumber === 0 || game.game_state?.bingoMode === "race");
  const myTurn = !!me && game?.status === "active" && !finished && run.possession === mySeat && (game.mode === "solo" || game.current_turn_user_id === user?.id);
  const computersTurn = !!me && game?.mode === "solo" && game.status === "active" && !finished && run.possession === oppSeat;

  const { stats, matchups } = useGameRecord("bingo", user?.id, finished);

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
    if (iWon) bingoSfx.win();
    const outcome = draw ? "draw" : iWon ? "win" : "loss";
    void (async () => {
      await updateGameState(game.id, {
        status: "completed",
        is_draw: draw,
        winner_user_id: draw ? null : iWon ? user.id : (opponent?.user_id ?? null),
        finished_at: new Date().toISOString(),
      });
      await bumpStats(user.id, "bingo", outcome);
      await refresh();
    })();
  }, [finished, game?.id, game?.status]);

  const finishRound = async (seat: Seat, result: RoundResult) => {
    if (!game || !user || !me || finished || game.status !== "active" || seat !== run.possession || (!myTurn && !computersTurn)) return;
    if (!Number.isInteger(result.drawsUsed) || result.drawsUsed < 1 || result.drawsUsed > MAX_DRAWS || result.points !== pointsForDraws(result.drawsUsed, result.won)) return;
    const key = game.id + ":" + moveNumber;
    if (submitted.current === key) return;
    submitted.current = key;
    setSaving(true);
    const next = applyRoundResult(run, seat, result);
    const n = moveNumber + 1;
    const nextTurnUserId = game.mode === "solo" ? user.id : next.possession === mySeat ? user.id : (opponent?.user_id ?? null);
    try {
      const { data, error } = await (supabase as any).from("games").update({
        game_state: { ...game.game_state, bingo: next, moveNumber: n },
        current_turn_user_id: nextTurnUserId,
      }).eq("id", game.id).eq("status", "active").eq("current_turn_user_id", user.id)
        .eq("game_state->>moveNumber", String(moveNumber)).select("*").maybeSingle();
      if (error || !data) throw new Error(error?.message || "Round changed on another device.");
      setGame(data);
      try { await recordMove(game.id, seat === mySeat ? user.id : null, n, { result, seat }); } catch { /* board state already committed */ }
      await refresh();
    } catch {
      submitted.current = null;
      toast({ title: "Could not save round", description: "Returning to the latest saved game.", variant: "destructive" });
      setSeated(false);
      await refresh().catch(() => {});
    } finally { setSaving(false); }
  };

  const finishRace = async (winner: "player" | "computer" | "draw") => {
    if (!game || !user || !me || !race || finished || game.status !== "active") return;
    const key = game.id + ":race";
    if (submitted.current === key) return;
    submitted.current = key;
    setSaving(true);
    const scores: [number, number] = [0, 0];
    const winnerSeat = winner === "draw" ? null : winner === "player" ? mySeat : oppSeat;
    if (winnerSeat !== null) scores[winnerSeat] = 1;
    const next: BingoState = { ...run, scores, bingos: [...scores], phase: "over", winnerSeat, roundNumber: 1 };
    try {
      const { data, error } = await (supabase as any).from("games").update({
        game_state: { ...game.game_state, bingoMode: "race", bingo: next, moveNumber: moveNumber + 1 },
        current_turn_user_id: user.id,
      }).eq("id", game.id).eq("status", "active").eq("current_turn_user_id", user.id)
        .eq("game_state->>moveNumber", String(moveNumber)).select("*").maybeSingle();
      if (error || !data) throw new Error(error?.message || "Match changed.");
      setGame(data);
      await refresh();
    } catch {
      submitted.current = null;
      toast({ title: "Could not save Bingo result", description: "Reconnect to try again.", variant: "destructive" });
      setSeated(false);
      await refresh().catch(() => {});
    } finally { setSaving(false); }
  };

  const rematch = async () => {
    if (!user || !game) return;
    try {
      const state = { bingo: initialBingo(), moveNumber: 0 };
      const g =
        game.mode === "solo"
          ? await createSoloGame("bingo", user.id, state)
          : opponent?.user_id
            ? await createMultiplayerGame("bingo", user.id, opponent.user_id, state)
            : null;
      if (g) {
        statsWritten.current = null;
        navigate(gameRoute("bingo", g.id), { replace: true });
      }
    } catch (e: any) {
      toast({ title: "Could not start a rematch", description: e.message, variant: "destructive" });
    }
  };

  const challengeOther = async (opponentId: string, name: string) => {
    if (!user) return;
    try {
      const g = await createMultiplayerGame("bingo", user.id, opponentId, { bingo: initialBingo(), moveNumber: 0 });
      toast({ title: `Challenge sent to ${name}` });
      navigate(gameRoute("bingo", g.id), { replace: true });
    } catch (e: any) {
      toast({ title: "Could not send the challenge", description: e.message, variant: "destructive" });
    }
  };

  const shareResult = async () => {
    const draw = run.winnerSeat === null;
    const iWon = run.winnerSeat === mySeat;
    const text = `I just ${draw ? "tied" : iWon ? "won" : "lost"} a game of Bingo on YAJ 🎱`;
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
    ? `Final score — you ${run.scores[mySeat]} · ${oppLabel} ${run.scores[oppSeat]}  •  Bingos ${run.bingos[mySeat]}-${run.bingos[oppSeat]}`
    : undefined;

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    bingoSfx.setMuted(next);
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
        {seated && !finished && !saving && (race ? !!me && game.status === "active" : myTurn || computersTurn) && (
          <BingoBoard
            key={`${game.id}-${run.possession}-${run.roundNumber}`}
            active
            auto={!race && !myTurn}
            race={race}
            onRaceComplete={winner => void finishRace(winner)}
            roundLabel={race ? "Live race · first valid Bingo wins" : roundLabel}
            myScore={run.scores[mySeat]}
            oppScore={run.scores[oppSeat]}
            muted={muted}
            onToggleMute={toggleMute}
            onBack={() => navigate("/games")}
            onQuit={quitGame}
            howToPlay={race ? ["Both cards receive the same called numbers.", "Tap called numbers on your card to mark them.", "Complete a row, column or diagonal and claim Bingo before the computer.", "Enable Voice for spoken numbers."] : HOW_TO_PLAY}
            onComplete={(result) => void finishRound(run.possession, result)}
          />
        )}

        {saving && <div role="status" className="absolute inset-0 flex items-center justify-center bg-slate-950 text-white"><Loader2 className="mr-2 h-5 w-5 animate-spin"/> Saving round…</div>}
        {seated && !finished && !saving && !race && !myTurn && !computersTurn && (
          <BingoBoard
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
          title="Bingo"
          subtitle={race ? "Live Bingo race — first valid claim wins" : game.mode === "solo" ? "Race to a line — solo vs Computer" : `Timed rounds — you vs ${opponentName}`}
          me={{ name: myName, avatarUrl: myAvatar }}
          them={{ name: oppLabel, avatarUrl: game.mode === "solo" ? null : opponentAvatar, isComputer: game.mode === "solo" }}
          stats={stats}
          matchups={matchups}
          onStart={() => {
            setSeated(true);
            void bingoSfx.prime();
          }}
          onBack={() => navigate("/games")}
          onPlaySolo={() => {
            if (game.mode === "solo" && game.status === "active") {
              setSeated(true);
              void bingoSfx.prime();
              return;
            }
            void (async () => {
              if (!user) return;
              try {
                const g = await createSoloGame("bingo", user.id, { bingo: initialBingo(), moveNumber: 0 });
                statsWritten.current = null;
                navigate(gameRoute("bingo", g.id), { replace: true });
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
        title="Challenge to Bingo"
      />
    </div>
  );
}
