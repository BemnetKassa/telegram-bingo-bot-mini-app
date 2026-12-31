import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CARTELA_COUNT,
  MAX_CARTELAS_PER_PLAYER,
  findWinningPatterns,
  generateCartela,
  marksFromCalled,
} from "@bingo/shared";
import { migrate } from "../src/db/migrations";
import { PGliteDb } from "../src/db/pglite";
import { BingoEngine } from "../src/game/bingoEngine";
import { loginOrRegister } from "../src/services/users";
import { moveCoins } from "../src/services/wallet";
import { testConfig } from "./helpers";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const LINE_PATTERN = /^(Row \d|Column [BINGO]|Diagonal [↘↙]|Four Corners)$/;

let db: PGliteDb;
let engine: BingoEngine | null = null;

beforeEach(async () => {
  db = new PGliteDb();
  await migrate(db);
});

afterEach(async () => {
  engine?.stop();
  engine = null;
  await db.close();
});

describe("BingoEngine rules", () => {
  it("only accepts the 10 ETB table", () => {
    engine = new BingoEngine(db, testConfig(), { botMin: 0, botMax: 0 });
    const state = engine.getRoundState(10, "spectator");
    expect(state.stake).toBe(10);
    expect(state.playerCartelas).toEqual([]);
    expect(state.nextRoundAt).toBeNull();
  });

  it("fills no mock/bot seats at live tables by default", () => {
    const config = testConfig();
    expect(config.bingoBotMin).toBe(0);
    expect(config.bingoBotMax).toBe(0);
    engine = new BingoEngine(db, config);
    const state = engine.getRoundState(10, "spectator");
    expect(state.takenCartelas).toEqual({});
    expect(state.players).toEqual([]);
    expect(state.derash).toBe(0);
  });

  it("lets a pending bot line claim win when the board is exhausted before the claim timer", async () => {
    const local = new BingoEngine(db, testConfig(), {
      registrationMs: 20,
      callMinMs: 5,
      callMaxMs: 5,
      finishedMs: 2_000,
      botClaimMs: 2_000,
      claimWindowMs: 100,
      botMin: 1,
      botMax: 1,
    });
    engine = local;
    await local.start();
    const started = Date.now();
    let state = local.getRoundState(10, "spectator");
    while (state.phase !== "finished" && Date.now() - started < 6_000) {
      await wait(25);
      state = local.getRoundState(10, "spectator");
    }
    expect(state.phase).toBe("finished");
    expect(state.called).toHaveLength(75);
    // The first complete pattern (row, column, diagonal or four corners) wins the Derash: 10 ETB
    // gross minus the 20% app fee (2 ETB) = 8 ETB. A pending bot claim timer is
    // honoured even when the 75th ball is called.
    expect(state.winner).toMatchObject({ kind: "other", prize: 8 });
    expect(state.winner?.pattern).toMatch(LINE_PATTERN);
    expect(state.winner?.cartela).toEqual(expect.any(Number));
  }, 15_000);

  it("keeps human buy-ins when a bot wins on a line (no refund, no payout)", async () => {
    const config = testConfig();
    const login = await loginOrRegister(db, config, { telegramId: 900000555, firstName: "HumanLoser" });
    expect(login.balance).toBe(10);

    const local = new BingoEngine(db, config, {
      registrationMs: 120,
      callMinMs: 5,
      callMaxMs: 5,
      finishedMs: 2_000,
      botClaimMs: 50,
      botMin: 1,
      botMax: 1,
    });
    engine = local;
    await local.start();

    // Reserve a free cartela while registration is open.
    const initial = local.getRoundState(10, login.user.id);
    let free = 1;
    while (initial.takenCartelas[free]) free += 1;
    const res = await local.selectCartela(login.user.id, "HumanLoser", 10, free);
    expect(res.ok).toBe(true);

    await wait(160);
    const live = local.getRoundState(10, login.user.id);
    expect(live.phase).toBe("live");
    expect(live.playerCartelas).toEqual([free]);

    const started = Date.now();
    let state = live;
    while (state.phase !== "finished" && Date.now() - started < 5_000) {
      await wait(25);
      state = local.getRoundState(10, login.user.id);
    }
    expect(state.phase).toBe("finished");
    // 10 ETB human + 10 ETB bot seat = 20 ETB gross; app keeps 2 ETB per stake (4 ETB).
    expect(state.winner).toMatchObject({ kind: "other", prize: 16 });
    expect(state.winner?.pattern).toMatch(LINE_PATTERN);
    expect(state.derash).toBe(16);
    const round = await db.query<{ derash: number; rake: number }>(
      "SELECT derash, rake FROM bingo_rounds ORDER BY round_no DESC LIMIT 1",
    );
    expect(round.rows[0]).toMatchObject({ derash: 16, rake: 4 });
    expect(state.finishedAt).not.toBeNull();
    expect(state.nextRoundAt).toBe((state.finishedAt as number) + 2_000);

    const balance = await db.query<{ balance: number; play_balance: number }>(
      "SELECT balance, play_balance FROM wallets WHERE user_id = $1",
      [login.user.id],
    );
    // The 10 ETB Play Wallet welcome bonus paid the 10 ETB buy-in; no refund and no payout.
    expect(Number(balance.rows[0].balance)).toBe(0);
    expect(Number(balance.rows[0].play_balance)).toBe(0);
    const ledger = await db.query<{ type: string; amount: number; balance_after: number }>(
      "SELECT type, amount, balance_after FROM ledger_entries WHERE wallet_id = $1 ORDER BY created_at, id",
      [login.user.id],
    );
    expect(ledger.rows.map((r) => r.type).sort()).toEqual(["buy_in", "signup_grant"]);
    expect(ledger.rows.some((r) => r.type === "refund")).toBe(false);
    expect(Number(ledger.rows.find((r) => r.type === "buy_in")?.balance_after)).toBe(0);
  }, 15_000);

  it("blocks cartela selection when total Play + Main balance cannot cover all selected cartelas", async () => {
    const config = testConfig();
    const login = await loginOrRegister(db, config, { telegramId: 900000557, firstName: "LowBalance" });
    expect(login.balance).toBe(10);

    const local = new BingoEngine(db, config, {
      registrationMs: 5_000,
      callMinMs: 10,
      callMaxMs: 10,
      finishedMs: 1_000,
      botMin: 0,
      botMax: 0,
    });
    engine = local;
    await local.start();

    const initial = local.getRoundState(10, login.user.id);
    const free: number[] = [];
    for (let n = 1; n <= CARTELA_COUNT && free.length < 3; n += 1) {
      if (!initial.takenCartelas[n]) free.push(n);
    }
    expect(free).toHaveLength(3);

    // 10 ETB covers one cartela only.
    expect((await local.selectCartela(login.user.id, "LowBalance", 10, free[0])).ok).toBe(true);
    const rejected = await local.selectCartela(login.user.id, "LowBalance", 10, free[1]);
    expect(rejected).toMatchObject({ ok: false, code: "INSUFFICIENT_FUNDS" });
    expect(rejected.reason).toContain("Low balance");
    expect(rejected.reason).toContain("20 ETB");
    expect(local.getRoundState(10, login.user.id).playerCartelas).toEqual([free[0]]);

    // Adding 10 ETB to Main raises the total to 20 ETB: a second cartela is allowed, a third is not.
    await moveCoins(db, {
      userId: login.user.id,
      type: "admin_credit",
      amount: 10,
      idempotencyKey: "test:low-balance:topup",
    });
    expect((await local.selectCartela(login.user.id, "LowBalance", 10, free[1])).ok).toBe(true);
    expect(await local.selectCartela(login.user.id, "LowBalance", 10, free[2])).toMatchObject({
      ok: false,
      code: "INSUFFICIENT_FUNDS",
    });
    expect(local.getRoundState(10, login.user.id).playerCartelas).toEqual([free[0], free[1]]);
  });

  it("holds up to three cartelas per player, rejects a fourth, and settles a line claim on the chosen cartela", async () => {
    const config = testConfig();
    const login = await loginOrRegister(db, config, { telegramId: 900000556, firstName: "ThreeCards" });
    expect(login.balance).toBe(10);
    // Top up to 30 ETB so all three 10 ETB cartelas can be bought in.
    await moveCoins(db, {
      userId: login.user.id,
      type: "admin_credit",
      amount: 20,
      idempotencyKey: "test:three-cards:topup",
    });

    const local = new BingoEngine(db, config, {
      registrationMs: 100,
      callMinMs: 10,
      callMaxMs: 10,
      finishedMs: 1_000,
      botMin: 0,
      botMax: 0,
    });
    engine = local;
    await local.start();

    const initial = local.getRoundState(10, login.user.id);
    const free: number[] = [];
    for (let n = 1; n <= CARTELA_COUNT && free.length < 4; n += 1) {
      if (!initial.takenCartelas[n]) free.push(n);
    }
    expect(free).toHaveLength(4);

    expect((await local.selectCartela(login.user.id, "ThreeCards", 10, free[0])).ok).toBe(true);
    expect((await local.selectCartela(login.user.id, "ThreeCards", 10, free[1])).ok).toBe(true);
    expect((await local.selectCartela(login.user.id, "ThreeCards", 10, free[2])).ok).toBe(true);
    expect(await local.selectCartela(login.user.id, "ThreeCards", 10, free[3])).toMatchObject({
      ok: false,
      code: "MAX_CARTELAS",
    });
    // Toggling an owned cartela off removes it, freeing a slot.
    expect((await local.selectCartela(login.user.id, "ThreeCards", 10, free[1])).ok).toBe(true);
    expect(local.getRoundState(10, login.user.id).playerCartelas).toEqual([free[0], free[2]]);
    expect((await local.selectCartela(login.user.id, "ThreeCards", 10, free[3])).ok).toBe(true);
    expect(local.getRoundState(10, login.user.id).playerCartelas).toEqual([free[0], free[2], free[3]]);

    await wait(130);
    const live = local.getRoundState(10, login.user.id);
    expect(live.phase).toBe("live");
    expect(live.playerCartelas).toEqual([free[0], free[2], free[3]]);
    // 30 ETB gross stakes minus 20% app fee (6 ETB) = 24 ETB Derash.
    expect(live.derash).toBe(MAX_CARTELAS_PER_PLAYER * 8);

    const owned = [free[0], free[2], free[3]];
    const cards = owned.map((cartela) => generateCartela(cartela));
    let target: { cartela: number; pattern: string } | null = null;
    const started = Date.now();
    while (!target && Date.now() - started < 4_000) {
      const snapshot = local.getRoundState(10, login.user.id);
      if (snapshot.phase !== "live") break;
      for (let i = 0; i < owned.length; i += 1) {
        const patterns = findWinningPatterns(marksFromCalled(cards[i], snapshot.called));
        if (patterns.length > 0) {
          target = { cartela: owned[i], pattern: patterns[0].label };
          break;
        }
      }
      if (!target) await wait(5);
    }
    expect(target).not.toBeNull();
    const { cartela, pattern } = target as { cartela: number; pattern: string };

    const claim = await local.claimBingo(login.user.id, 10, pattern, cartela);
    expect(claim).toMatchObject({ ok: true, prize: 24, pattern });

    const finished = local.getRoundState(10, login.user.id);
    expect(finished.phase).toBe("finished");
    expect(finished.winner).toMatchObject({
      kind: "you",
      name: "ThreeCards",
      cartela,
      pattern,
      prize: 24,
    });

    const entries = await db.query<{ cartela: number; status: string; prize: number }>(
      `SELECT cartela, status, prize FROM bingo_entries
       WHERE round_id = (SELECT id FROM bingo_rounds ORDER BY round_no DESC LIMIT 1) AND user_id = $1
       ORDER BY cartela`,
      [login.user.id],
    );
    expect(entries.rows).toHaveLength(3);
    for (const entry of entries.rows) {
      if (Number(entry.cartela) === cartela) {
        expect(entry).toMatchObject({ status: "won", prize: 24 });
      } else {
        expect(entry).toMatchObject({ status: "lost", prize: 0 });
      }
    }

    // 30 ETB starting (10 Play bonus + 20 Main top-up) - 30 ETB buy-in + 24 ETB prize.
    // The app keeps 6 ETB (20% of 30 ETB stakes); prize goes to the withdrawable Main Wallet.
    const balance = await db.query<{ balance: number; play_balance: number }>(
      "SELECT balance, play_balance FROM wallets WHERE user_id = $1",
      [login.user.id],
    );
    expect(Number(balance.rows[0].play_balance)).toBe(0);
    expect(Number(balance.rows[0].balance)).toBe(24);
  }, 15_000);

  it("uses full names and splits the Derash when two players claim in the same window", async () => {
    const config = testConfig();
    const first = await loginOrRegister(db, config, {
      telegramId: 900000601,
      firstName: "Abebe",
      lastName: "Kebede",
    });
    const second = await loginOrRegister(db, config, {
      telegramId: 900000602,
      firstName: "Sara",
      lastName: "Tesfaye",
    });

    const local = new BingoEngine(db, config, {
      registrationMs: 100,
      callMinMs: 20,
      callMaxMs: 20,
      finishedMs: 1_000,
      claimWindowMs: 300,
      botMin: 0,
      botMax: 0,
    });
    engine = local;
    await local.start();

    const initial = local.getRoundState(10, first.user.id);
    const free: number[] = [];
    for (let n = 1; n <= CARTELA_COUNT && free.length < 2; n += 1) {
      if (!initial.takenCartelas[n]) free.push(n);
    }
    expect(free).toHaveLength(2);
    expect((await local.selectCartela(first.user.id, "Abebe Kebede", 10, free[0])).ok).toBe(true);
    expect((await local.selectCartela(second.user.id, "Sara Tesfaye", 10, free[1])).ok).toBe(true);

    await wait(140);
    const live = local.getRoundState(10, first.user.id);
    expect(live.phase).toBe("live");
    // Two 10 ETB stakes: app keeps 4 ETB (20%), 16 ETB goes to the Derash.
    expect(live.derash).toBe(16);

    const firstCard = generateCartela(free[0]);
    const secondCard = generateCartela(free[1]);
    const started = Date.now();
    while (Date.now() - started < 5_000) {
      const snapshot = local.getRoundState(10, first.user.id);
      if (snapshot.phase !== "live") break;
      const firstPatterns = findWinningPatterns(marksFromCalled(firstCard, snapshot.called));
      const secondPatterns = findWinningPatterns(marksFromCalled(secondCard, snapshot.called));
      if (firstPatterns.length > 0 && secondPatterns.length > 0) {
        const [firstClaim, secondClaim] = await Promise.all([
          local.claimBingo(first.user.id, 10, firstPatterns[0].label, free[0]),
          local.claimBingo(second.user.id, 10, secondPatterns[0].label, free[1]),
        ]);
        expect(firstClaim).toMatchObject({ ok: true, prize: 8, pattern: firstPatterns[0].label });
        expect(secondClaim).toMatchObject({ ok: true, prize: 8, pattern: secondPatterns[0].label });

        const firstView = local.getRoundState(10, first.user.id);
        const secondView = local.getRoundState(10, second.user.id);
        expect(firstView.phase).toBe("finished");
        expect(firstView.winners).toHaveLength(2);
        expect(firstView.winners?.[0]).toMatchObject({
          kind: "you",
          name: "Abebe Kebede",
          cartela: free[0],
          pattern: firstPatterns[0].label,
          prize: 8,
        });
        expect(firstView.winners?.[1]).toMatchObject({
          kind: "other",
          name: "Sara Tesfaye",
          cartela: free[1],
          pattern: secondPatterns[0].label,
          prize: 8,
        });
        expect(secondView.winners?.[0]).toMatchObject({
          kind: "other",
          name: "Abebe Kebede",
          cartela: free[0],
        });
        expect(secondView.winners?.[1]).toMatchObject({
          kind: "you",
          name: "Sara Tesfaye",
          cartela: free[1],
        });
        expect(firstView.winner).toMatchObject({ name: "Abebe Kebede", prize: 8 });

        const entries = await db.query<{ user_id: string; cartela: number; status: string; prize: number }>(
          `SELECT user_id, cartela, status, prize FROM bingo_entries
           WHERE round_id = (SELECT id FROM bingo_rounds ORDER BY round_no DESC LIMIT 1)
           ORDER BY cartela`,
        );
        expect(entries.rows).toHaveLength(2);
        for (const entry of entries.rows) {
          expect(entry).toMatchObject({ status: "won", prize: 8 });
        }
        const balances = await db.query<{ user_id: string; balance: number; play_balance: number }>(
          "SELECT user_id, balance, play_balance FROM wallets WHERE user_id IN ($1, $2)",
          [first.user.id, second.user.id],
        );
        const byUser = new Map(
          balances.rows.map((row) => [row.user_id, { balance: Number(row.balance), play: Number(row.play_balance) }]),
        );
        // Both players' 10 ETB Play bonuses funded their entries; each 8 ETB share of the
        // 16 ETB Derash lands in Main (the app keeps the other 4 ETB as its 20% fee).
        expect(byUser.get(first.user.id)).toEqual({ balance: 8, play: 0 });
        expect(byUser.get(second.user.id)).toEqual({ balance: 8, play: 0 });
        return;
      }
      await wait(2);
    }
    throw new Error("Both players never completed a line before the round ended");
  }, 15_000);
});
