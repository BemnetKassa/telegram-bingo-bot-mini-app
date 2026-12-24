import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrations";
import { PGliteDb } from "../src/db/pglite";
import { loginOrRegister } from "../src/services/users";
import { creditRefund, debitBuyIn, getWallet, moveCoins } from "../src/services/wallet";
import { testConfig } from "./helpers";

let db: PGliteDb;

beforeEach(async () => {
  db = new PGliteDb();
  await migrate(db);
});

afterEach(async () => {
  await db.close();
});

async function newPlayer(telegramId: number) {
  return loginOrRegister(db, testConfig(), { telegramId, firstName: `Player${telegramId}` });
}

/** Gives the player a known Play/Main split by crediting each bucket. */
async function fundSplit(userId: string, play: number, main: number) {
  if (play > 0) {
    await moveCoins(db, {
      userId,
      type: "admin_credit",
      amount: play,
      walletKind: "play",
      idempotencyKey: `fund:play:${userId}:${randomUUID()}`,
    });
  }
  if (main > 0) {
    await moveCoins(db, {
      userId,
      type: "admin_credit",
      amount: main,
      walletKind: "main",
      idempotencyKey: `fund:main:${userId}:${randomUUID()}`,
    });
  }
}

async function ledgerRows(userId: string, type: string) {
  const res = await db.query<{
    amount: number;
    balance_after: number;
    wallet_kind: string;
    idempotency_key: string;
    metadata: Record<string, unknown> | string | null;
  }>(
    `SELECT amount, balance_after, wallet_kind, idempotency_key, metadata
       FROM ledger_entries
      WHERE wallet_id = $1 AND type = $2
      ORDER BY wallet_kind`,
    [userId, type],
  );
  return res.rows.map((row) => ({
    ...row,
    amount: Number(row.amount),
    balance_after: Number(row.balance_after),
    metadata:
      typeof row.metadata === "string"
        ? (JSON.parse(row.metadata) as Record<string, unknown>)
        : row.metadata,
  }));
}

describe("Play and Main wallet split", () => {
  it("credits the signup grant to the Play Wallet and keeps legacy balances in Main", async () => {
    const player = await newPlayer(5001);
    expect(player).toMatchObject({ balance: 10, playBalance: 10, mainBalance: 0 });
    expect(await getWallet(db, player.user.id)).toEqual({ balance: 10, playBalance: 10, mainBalance: 0 });

    // A pre-split wallet row has its historical balance in `balance` (now Main) and 0 play_balance.
    const legacyId = randomUUID();
    await db.query(
      `INSERT INTO users (id, telegram_id, first_name, referral_code, created_at, last_seen_at)
       VALUES ($1, 5002, 'Legacy', 'LEGACY01', now(), now())`,
      [legacyId],
    );
    await db.query("INSERT INTO wallets (user_id, balance, updated_at) VALUES ($1, 75, now())", [legacyId]);
    expect(await getWallet(db, legacyId)).toEqual({ balance: 75, playBalance: 0, mainBalance: 75 });
  });

  it("debits a buy-in from Play first, then Main, and records both buckets", async () => {
    const player = await newPlayer(5003);
    await fundSplit(player.user.id, 5, 25); // play 15, main 25
    const gameId = randomUUID();
    const key = `buyin:${gameId}:${player.user.id}`;

    const move = await debitBuyIn(db, {
      userId: player.user.id,
      amount: 20,
      idempotencyKey: key,
      gameId,
      metadata: { cartelas: [3, 7] },
    });
    expect(move).toMatchObject({
      balance: 20,
      playBalance: 0,
      mainBalance: 20,
      playDebited: 15,
      mainDebited: 5,
      duplicate: false,
    });
    expect(move.entryIds).toHaveLength(2);

    const rows = await ledgerRows(player.user.id, "buy_in");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      amount: -5,
      balance_after: 20,
      wallet_kind: "main",
      idempotency_key: `${key}:main`,
      metadata: { playPortion: 15, mainPortion: 5, cartelas: [3, 7] },
    });
    expect(rows[1]).toMatchObject({
      amount: -15,
      balance_after: 0,
      wallet_kind: "play",
      idempotency_key: `${key}:play`,
      metadata: { playPortion: 15, mainPortion: 5, cartelas: [3, 7] },
    });

    // Replaying the same buy-in key is a no-op and reports what was originally debited.
    const replay = await debitBuyIn(db, {
      userId: player.user.id,
      amount: 20,
      idempotencyKey: key,
      gameId,
    });
    expect(replay).toMatchObject({
      duplicate: true,
      balance: 20,
      playBalance: 0,
      mainBalance: 20,
      playDebited: 15,
      mainDebited: 5,
    });
    expect(await getWallet(db, player.user.id)).toEqual({ balance: 20, playBalance: 0, mainBalance: 20 });
  });

  it("rejects a buy-in that the combined wallets cannot cover without moving any coins", async () => {
    const player = await newPlayer(5004);
    await fundSplit(player.user.id, 0, 0); // play 10, main 0

    await expect(
      debitBuyIn(db, {
        userId: player.user.id,
        amount: 20,
        idempotencyKey: "buyin:insufficient",
        gameId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
    expect(await getWallet(db, player.user.id)).toEqual({ balance: 10, playBalance: 10, mainBalance: 0 });
    expect(await ledgerRows(player.user.id, "buy_in")).toHaveLength(0);
  });

  it("refunds a full buy-in back to the original Play/Main split", async () => {
    const player = await newPlayer(5005);
    await fundSplit(player.user.id, 5, 25); // play 15, main 25
    const gameId = randomUUID();
    await debitBuyIn(db, {
      userId: player.user.id,
      amount: 20,
      idempotencyKey: `buyin:${gameId}:${player.user.id}`,
      gameId,
      metadata: { cartelas: [3, 7] },
    });
    expect(await getWallet(db, player.user.id)).toEqual({ balance: 20, playBalance: 0, mainBalance: 20 });

    const refundKey = `refund:${gameId}:${player.user.id}`;
    const refund = await creditRefund(db, {
      userId: player.user.id,
      amount: 20,
      idempotencyKey: refundKey,
      gameId,
      metadata: { reason: "no_winner" },
    });
    expect(refund).toMatchObject({
      balance: 40,
      playBalance: 15,
      mainBalance: 25,
      playRefunded: 15,
      mainRefunded: 5,
      duplicate: false,
    });

    const rows = await ledgerRows(player.user.id, "refund");
    expect(rows.map((r) => [r.wallet_kind, r.amount, r.balance_after])).toEqual([
      ["main", 5, 25],
      ["play", 15, 15],
    ]);

    const replay = await creditRefund(db, {
      userId: player.user.id,
      amount: 20,
      idempotencyKey: refundKey,
      gameId,
    });
    expect(replay).toMatchObject({
      duplicate: true,
      playBalance: 15,
      mainBalance: 25,
      playRefunded: 15,
      mainRefunded: 5,
    });
    expect(await getWallet(db, player.user.id)).toEqual({ balance: 40, playBalance: 15, mainBalance: 25 });
  });

  it("restores the exact split across per-cartela crash refunds", async () => {
    const player = await newPlayer(5006);
    await fundSplit(player.user.id, 5, 25); // play 15, main 25
    const roundId = randomUUID();
    const cartelas = [3, 7];
    await debitBuyIn(db, {
      userId: player.user.id,
      amount: 20,
      idempotencyKey: `bingo:${roundId}:buyin:${player.user.id}`,
      gameId: roundId,
      metadata: { cartelas },
    });

    // Each 10 ETB cartela refund is split so the two together return 15 Play + 5 Main.
    const first = await creditRefund(db, {
      userId: player.user.id,
      amount: 10,
      idempotencyKey: `bingo:${roundId}:refund:${player.user.id}:3`,
      gameId: roundId,
      metadata: { reason: "server_restart", cartela: 3 },
    });
    expect(first).toMatchObject({ playRefunded: 8, mainRefunded: 2, playBalance: 8, mainBalance: 22 });

    const second = await creditRefund(db, {
      userId: player.user.id,
      amount: 10,
      idempotencyKey: `bingo:${roundId}:refund:${player.user.id}:7`,
      gameId: roundId,
      metadata: { reason: "server_restart", cartela: 7 },
    });
    expect(second).toMatchObject({ playRefunded: 7, mainRefunded: 3, playBalance: 15, mainBalance: 25 });
  });

  it("refunds pre-split buy-ins (no split metadata) entirely to Main", async () => {
    const player = await newPlayer(5007);
    // Turn this account into a legacy pre-split wallet: 90 ETB Main, 0 Play, plus the old buy-in row.
    await db.query("UPDATE wallets SET balance = 90, play_balance = 0 WHERE user_id = $1", [player.user.id]);
    await db.query("DELETE FROM ledger_entries WHERE wallet_id = $1", [player.user.id]);
    const gameId = randomUUID();
    await db.query(
      `INSERT INTO ledger_entries (id, wallet_id, game_id, type, amount, balance_after, idempotency_key, metadata, wallet_kind, created_at)
       VALUES ($1, $2, $3, 'buy_in', -10, 90, $4, NULL, 'main', now())`,
      [randomUUID(), player.user.id, gameId, `legacy-buyin:${gameId}`],
    );

    const refund = await creditRefund(db, {
      userId: player.user.id,
      amount: 10,
      idempotencyKey: `refund:legacy:${gameId}`,
      gameId,
      metadata: { reason: "server_restart", cartela: 1 },
    });
    expect(refund).toMatchObject({
      balance: 100,
      playBalance: 0,
      mainBalance: 100,
      playRefunded: 0,
      mainRefunded: 10,
    });
    expect(await getWallet(db, player.user.id)).toEqual({ balance: 100, playBalance: 0, mainBalance: 100 });
  });

  it("credits admin adjustments and winnings to Main by default and to Play explicitly", async () => {
    const player = await newPlayer(5008);
    const mainCredit = await moveCoins(db, {
      userId: player.user.id,
      type: "admin_credit",
      amount: 50,
      idempotencyKey: "split:default-main",
    });
    expect(mainCredit).toMatchObject({ balance: 60, playBalance: 10, mainBalance: 50, walletKind: "main" });

    const winnings = await moveCoins(db, {
      userId: player.user.id,
      type: "line_win",
      amount: 30,
      walletKind: "main",
      idempotencyKey: "split:win",
    });
    expect(winnings).toMatchObject({ balance: 90, playBalance: 10, mainBalance: 80 });

    const playDebit = await moveCoins(db, {
      userId: player.user.id,
      type: "admin_debit",
      amount: -4,
      walletKind: "play",
      idempotencyKey: "split:play-debit",
    });
    expect(playDebit).toMatchObject({ balance: 86, playBalance: 6, mainBalance: 80, walletKind: "play" });
  });
});
