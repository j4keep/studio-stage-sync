import { GameType, isGameAvailable } from "@/lib/games";
import { EMPTY_BOARD } from "@/lib/tic-tac-toe";
import { C4_EMPTY } from "@/lib/connect-four";
import { pickQuestions } from "@/lib/trivia";
import { initialPool } from "@/lib/pool";
import { initialKnockHockey } from "@/lib/knock-hockey-run";
import { initialBingo } from "@/lib/bingo-run";

export const GAME_PATHS: Record<GameType, string> = {
  tic_tac_toe: "tic-tac-toe",
  connect_four: "connect-four",
  checkers: "checkers",
  dominoes: "dominoes",
  trivia: "trivia",
  yaj_dash: "dash",
  pool: "pool",
  boxing: "boxing",
  battleship: "battleship",
  driving: "driving",
  poker: "poker",
  pop_shot: "pop-shot",
  knock_hockey: "knock-hockey",
  bingo: "bingo",
  word_link: "word-link",
  mini_golf: "mini-golf",
  snake_royale: "snake-royale",
  obby: "obby",
  city_run: "city-run",
  treasure_rush: "treasure-rush",
  tower_escape: "tower-escape",
  survival_island: "survival-island",
  neighborhood: "neighborhood",
  sugar_rush: "sugar-rush",
};

export function gameRoute(type: GameType, id?: string) {
  if (!isGameAvailable(type)) return "/games";
  const base = `/games/${GAME_PATHS[type]}`;
  return id ? `${base}/${id}` : base;
}

export function initialStateFor(type: GameType): any {
  if (!isGameAvailable(type)) throw new Error("This game has been retired.");
  switch (type) {
    case "tic_tac_toe": return { board: EMPTY_BOARD, moveNumber: 0 };
    case "connect_four": return { board: C4_EMPTY, moveNumber: 0 };
    case "trivia": return { questions: pickQuestions(), i: 0, scores: [0, 0], moveNumber: 0 };
    case "pool": return { pool: initialPool(), moveNumber: 0 };
    case "knock_hockey": return { knockHockey: initialKnockHockey(), moveNumber: 0 };
    case "bingo": return { bingo: initialBingo(), moveNumber: 0 };
    default: return { moveNumber: 0 };
  }
}
