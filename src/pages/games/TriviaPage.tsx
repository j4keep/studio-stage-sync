import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import GameShell from "@/components/games/GameShell";
import { useTurnGame } from "@/hooks/use-turn-game";
import { TRIVIA_BANK, TRIVIA_ROUND, computerAnswer, pickQuestions } from "@/lib/trivia";
import { bumpStats, createMultiplayerGame, createSoloGame, recordMove } from "@/lib/games";
import { gameRoute } from "@/lib/game-routes";
import GameLiveDock from "@/components/games/live/GameLiveDock";
import PendingChallengeGate from "@/components/games/PendingChallengeGate";

export default function TriviaPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { game, setGame, loading, refresh, me, opponent, opponentName, opponentAvatar } = useTurnGame(id, user?.id);
  const [picked, setPicked] = useState<number | null>(null);
  const written = useRef<string | null>(null);
  const answering = useRef(false);
  const [saving, setSaving] = useState(false);
  const activeId = useRef(id);
  activeId.current = id;

  const questions: number[] = game?.game_state?.questions || [];
  const i: number = game?.game_state?.i ?? 0;
  const scores: number[] = game?.game_state?.scores || [0, 0];
  const moveNumber: number = game?.game_state?.moveNumber ?? 0;
  const mySeat: 0 | 1 = ((me?.seat ?? 1) === 1 ? 0 : 1) as 0 | 1;
  const oppSeat: 0 | 1 = mySeat === 0 ? 1 : 0;
  const finished = questions.length > 0 && i >= questions.length;
  const myTurn = !!me && game?.id === id && game?.status === "active" && game.current_turn_user_id === user?.id && !finished && !(game.game_state?.answered || []).includes(mySeat);
  const question = !finished && questions.length ? TRIVIA_BANK[questions[i]] : null;
  const stage = Math.min(3, Math.floor(i / 4) + 1);
  const stageQuestion = (i % 4) + 1;
  const cpuAccuracy = stage === 1 ? 0.58 : stage === 2 ? 0.68 : 0.76;

  useEffect(() => {
    if (!game || !user || !me || !finished || saving || game.status !== "active" || written.current === game.id) return;
    written.current = game.id;
    const mine = scores[mySeat] ?? 0;
    const theirs = scores[oppSeat] ?? 0;
    const draw = mine === theirs;
    void (async () => {
      try {
        const now = new Date().toISOString();
        const {data,error} = await (supabase as any).from("games").update({
          status:"completed",is_draw:draw,winner_user_id:draw?null:mine>theirs?user.id:opponent?.user_id??null,
          finished_at:now,is_live:false,live_ended_at:now
        }).eq("id",game.id).eq("status","active").eq("game_state->>moveNumber",String(moveNumber)).select("*").maybeSingle();
        if(error)throw error;
        if(data){if(activeId.current===game.id)setGame(data);await bumpStats(user.id,"trivia",draw?"draw":mine>theirs?"win":"loss",mine);}
        await refresh();
      }catch(e:any){toast({title:"Could not save match result",description:e.message,variant:"destructive"});await refresh();}
    })();
  }, [finished,game?.id,game?.status,me?.id,saving]);

  const answer = async (option: number) => {
    if(!game||!user||!myTurn||!question||answering.current||!Number.isInteger(option)||option<0||option>=question.options.length)return;
    answering.current=true;setPicked(option);setSaving(true);
    const correct=question.a===option;
    const nextScores=[...scores];
    if(correct)nextScores[mySeat]=(nextScores[mySeat]??0)+1;
    let nextI=i,n=moveNumber+1,nextTurn=opponent?.user_id??null;
    const moves=[{userId:user.id as string|null,n,option,correct}];
    let answered:number[]=[];
    if(game.mode==="solo"){
      const cpu=computerAnswer(questions[i],cpuAccuracy);
      const cpuCorrect=cpu===question.a;
      if(cpuCorrect)nextScores[oppSeat]=(nextScores[oppSeat]??0)+1;
      moves.push({userId:null,n:++n,option:cpu,correct:cpuCorrect});
      nextI=i+1;nextTurn=user.id;
    }else{
      const prior=(game.game_state?.answered as number[])||[];
      if(prior.includes(oppSeat)) nextI=i+1;
      else answered=[mySeat];
    }
    try {
      const state={...game.game_state,questions,i:nextI,scores:nextScores,moveNumber:n,answered};
      // Keep the answer feedback visible before moving to the next question.
      await new Promise<void>(resolve=>window.setTimeout(resolve,700));
      if(activeId.current!==game.id)return;
      const {data,error}=await (supabase as any).from("games").update({game_state:state,current_turn_user_id:nextTurn})
        .eq("id",game.id).eq("status","active").eq("current_turn_user_id",user.id).eq("game_state->>moveNumber",String(moveNumber)).select("*").maybeSingle();
      if(error||!data)throw new Error(error?.message||"Question already changed. Please try again.");
      if(activeId.current===game.id)setGame(data);
      for(const m of moves){try{await recordMove(game.id,m.userId,m.n,{q:questions[i],option:m.option,correct:m.correct});}catch{/* confirmed state is authoritative */}}
      await refresh();
    }catch(e:any){toast({title:"Could not save answer",description:e.message,variant:"destructive"});await refresh();}
    finally{answering.current=false;setPicked(null);setSaving(false);}
  };

  const newState = () => ({ questions: pickQuestions(TRIVIA_ROUND), i: 0, scores: [0, 0], moveNumber: 0 });

  const rematch = async () => {
    if (!user || !game) return;
    try {
      const g =
        game.mode === "solo"
          ? await createSoloGame("trivia", user.id, newState())
          : opponent?.user_id
            ? await createMultiplayerGame("trivia", user.id, opponent.user_id, newState())
            : null;
      if (g) navigate(gameRoute("trivia", g.id), { replace: true });
    } catch (e: any) {
      toast({ title: "Could not start a rematch", description: e.message, variant: "destructive" });
    }
  };

  const challenge = async (opponentId: string, name: string) => {
    if (!user) return;
    try {
      const g = await createMultiplayerGame("trivia", user.id, opponentId, newState());
      toast({ title: `Challenge sent to ${name}` });
      navigate(gameRoute("trivia", g.id), { replace: true });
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

  const mine = scores[mySeat] ?? 0;
  const theirs = scores[oppSeat] ?? 0;
  const status = game.status === "waiting"
    ? `Waiting for ${opponentName} to accept`
    : game.status === "cancelled"
      ? "Challenge declined"
      : finished
        ? mine === theirs
          ? `Tie — ${mine} each`
          : mine > theirs
            ? `Victory — ${mine} to ${theirs}`
            : `${opponentName} wins — ${theirs} to ${mine}`
        : myTurn
          ? `Stage ${stage} of 3 · Question ${stageQuestion} of 4`
          : `${opponentName} is answering`;

  return (
    <GameShell
      gameType="trivia"
      gameId={game.id}
      waitingForOpponent={game.mode === "multiplayer" && game.status === "waiting" && game.host_user_id === user?.id}
      title="Trivia Battle"
      subtitle={game.mode === "solo" ? "Solo vs Computer" : `You vs ${opponentName}`}
      status={status}
      finished={finished}
      shareText={`I scored ${mine}/${questions.length} in Trivia Battle on YAJ ❓`}
      onRematch={rematch}
      onChallenge={challenge}
      me={{ name: "You", meta: `${mine} correct` }}
      them={{
        name: opponentName,
        avatarUrl: opponentAvatar,
        isComputer: opponent?.is_computer ?? game.mode === "solo",
        meta: `${theirs} correct`,
      }}
      myTurn={myTurn}
      outcome={finished ? (mine === theirs ? "draw" : mine > theirs ? "win" : "loss") : undefined}
      resultTitle={mine === theirs ? "Dead heat" : mine > theirs ? "You win the round!" : `${opponentName} wins`}
      resultDetail={`Final score ${mine} — ${theirs}`}
    >
      <div className="mx-auto max-w-[420px]">
        <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 p-3 text-sm font-black text-white">
          <span>You {mine}</span>
          <span className="rounded-full border border-primary/25 bg-primary/10 px-2 py-1 text-[10px] uppercase tracking-wider text-primary">
            Stage {finished ? 3 : stage}/3
          </span>
          <span>
            {theirs} {opponentName}
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs font-bold text-white/70"><span>Question {Math.min(i+1,questions.length)} of {questions.length}</span><span>{Math.round(Math.min(1,i/Math.max(1,questions.length))*100)}% complete</span></div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-primary transition-all" style={{width:`${Math.min(100,i/Math.max(1,questions.length)*100)}%`}}/></div>
        {question ? (
          <div
            key={i}
            className="mt-4 animate-fade-in rounded-2xl border border-white/10 p-4"
            style={{
              background: "linear-gradient(160deg, hsl(232 40% 16%), hsl(234 45% 10%))",
              boxShadow: "0 22px 44px -20px rgba(0,0,0,0.8), inset 0 1px 0 rgba(255,255,255,0.08)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-primary">{question.category}</p>
              <p className="text-[10px] font-black uppercase tracking-wider text-white/45">
                Stage {stage} · {stageQuestion}/4
              </p>
            </div>
            <p className="mt-1 text-base font-black leading-snug text-white">{question.q}</p>
            {picked !== null && <p role="status" className={`mt-2 text-xs font-bold ${picked===question.a?"text-emerald-300":"text-rose-300"}`}>{picked===question.a?"Correct!":"Incorrect — correct answer highlighted"}</p>}
            <div className="mt-3 space-y-2">
              {question.options.map((opt, oi) => {
                const isPicked = picked === oi;
                const reveal = picked !== null;
                const correct = oi === question.a;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={!myTurn || saving || picked !== null}
                    onClick={() => answer(oi)}
                    className={`w-full rounded-xl border px-3 py-3 text-left text-sm font-bold text-white transition ${
                      reveal && correct
                        ? "border-emerald-400 bg-emerald-500/25"
                        : reveal && isPicked
                          ? "border-destructive bg-destructive/25"
                          : "border-white/12 bg-white/5 active:scale-[0.99] hover:border-primary/50"
                    } disabled:opacity-70`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="mt-6 text-center text-sm text-white/55">
            {finished ? "Round complete." : "Waiting for the next question…"}
          </p>
        )}
      </div>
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

