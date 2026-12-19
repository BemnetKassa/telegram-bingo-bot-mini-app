import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrations";
import { PGliteDb } from "../src/db/pglite";
import { BingoEngine } from "../src/game/bingoEngine";
import { testConfig } from "./helpers";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("BingoEngine edge cases", () => {
  it("lets a pending bot full-house claim win when the 75th ball is called before the claim timer", async () => {
    const db = new PGliteDb();
    await migrate(db);
    const engine = new BingoEngine(db, testConfig(), {
      registrationMs: 20,
      callMinMs: 5,
      callMaxMs: 5,
      finishedMs: 2_000,
      botClaimMs: 500,
      botMin: 1,
      botMax: 1,
    });
    await engine.start();
    try {
      const started = Date.now();
      let state = engine.getRoundState(10, "spectator");
      while (state.phase !== "finished" && Date.now() - started < 6_000) {
        await wait(25);
        state = engine.getRoundState(10, "spectator");
      }
      expect(state.phase).toBe("finished");
      expect(state.called).toHaveLength(75);
      // The board is exhausted, but a bot completed a full house on the last
      // balls: it claims and takes the derash instead of the round refunding.
      expect(state.winner).toMatchObject({ kind: "other", pattern: "Full House", prize: 10 });
    } finally {
      engine.stop();
      await db.close();
    }
  }, 15_000);
});
