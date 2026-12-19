import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrations";
import { PGliteDb } from "../src/db/pglite";
import { BingoEngine } from "../src/game/bingoEngine";
import { loginOrRegister } from "../src/services/users";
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

  it("keeps human buy-ins when a bot wins the full house (no refund, no payout)", async () => {
    const db = new PGliteDb();
    await migrate(db);
    const config = testConfig();
    const login = await loginOrRegister(db, config, { telegramId: 900000555, firstName: "HumanLoser" });
    expect(login.balance).toBe(500);

    const engine = new BingoEngine(db, config, {
      registrationMs: 120,
      callMinMs: 5,
      callMaxMs: 5,
      finishedMs: 2_000,
      botClaimMs: 50,
      botMin: 1,
      botMax: 1,
    });
    await engine.start();
    try {
      // Reserve a free cartela while registration is open.
      const initial = engine.getRoundState(10, login.user.id);
      let free = 1;
      while (initial.takenCartelas[free]) free += 1;
      const res = await engine.selectCartela(login.user.id, "HumanLoser", 10, free);
      expect(res.ok).toBe(true);

      await wait(160);
      const live = engine.getRoundState(10, login.user.id);
      expect(live.phase).toBe("live");
      expect(live.playerCartela).toBe(free);

      const started = Date.now();
      let state = live;
      while (state.phase !== "finished" && Date.now() - started < 5_000) {
        await wait(25);
        state = engine.getRoundState(10, login.user.id);
      }
      expect(state.phase).toBe("finished");
      expect(state.winner).toMatchObject({ kind: "other", pattern: "Full House", prize: 20 });
      expect(state.derash).toBe(20);

      const balance = await db.query<{ balance: number }>("SELECT balance FROM wallets WHERE user_id = $1", [login.user.id]);
      expect(Number(balance.rows[0].balance)).toBe(490);
      const ledger = await db.query<{ type: string; amount: number; balance_after: number }>(
        "SELECT type, amount, balance_after FROM ledger_entries WHERE wallet_id = $1 ORDER BY created_at, id",
        [login.user.id],
      );
      expect(ledger.rows.map((r) => r.type).sort()).toEqual(["buy_in", "signup_grant"]);
      expect(ledger.rows.some((r) => r.type === "refund")).toBe(false);
      expect(Number(ledger.rows.find((r) => r.type === "buy_in")?.balance_after)).toBe(490);
    } finally {
      engine.stop();
      await db.close();
    }
  }, 15_000);
});
