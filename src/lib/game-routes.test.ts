import { describe, expect, it } from "vitest";
import { ACTIVE_GAME_TYPES, isGameAvailable, type GameType } from "@/lib/games";
import { gameRoute, initialStateFor } from "@/lib/game-routes";
describe("launch games", () => {
  it("has exactly eight distinct active games", () => {
    expect(new Set(ACTIVE_GAME_TYPES).size).toBe(8);
    for (const type of ACTIVE_GAME_TYPES) {
      expect(isGameAvailable(type)).toBe(true);
      expect(gameRoute(type)).not.toBe("/games");
      expect(initialStateFor(type)).toBeDefined();
    }
  });
  it.each(["battleship","boxing","checkers","city_run","dominoes","driving","mini_golf","neighborhood","obby","poker","pop_shot","snake_royale","survival_island","tower_escape","treasure_rush","word_link"] as GameType[])("retires %s", type => {
    expect(isGameAvailable(type)).toBe(false);
    expect(gameRoute(type, "old-id")).toBe("/games");
    expect(() => initialStateFor(type)).toThrow();
  });
});
