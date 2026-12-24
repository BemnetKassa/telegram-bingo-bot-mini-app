import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { deriveBallOrder, sha256Hex, type GameResult, type GameSnapshot, type RoomSummary } from "@bingo/shared";
import type { Socket } from "socket.io-client";
import type { AppInstance } from "../src/app";
import { PGliteDb } from "../src/db/pglite";
import { migrate } from "../src/db/migrations";
import { GameEngine } from "../src/game/engine";
import { ADMIN_TELEGRAM_ID, connectSocket, createTestApp, listen, login, testConfig, waitFor } from "./helpers";

const BRONZE_ROOM_ID = "00000000-0000-4000-8000-000000000001";
let app: AppInstance | null = null;
let socket: Socket | null = null;

afterEach(async () => {
  socket?.disconnect();
  socket = null;
  if (app) {
    await app.close();
    app = null;
  }
});

describe("multiplayer game engine over Socket.IO", () => {
  it("runs a complete round with bots, settles payouts and reveals the seed", async () => {
    app = await createTestApp();
    const port = await listen(app);
    const player = await login(app, 2001, { firstName: "Hanna" });
    socket = await connectSocket(port, player.token);

    const roomPromise = waitFor<RoomSummary>(socket, "room:update");
    socket.emit("room:subscribe", { roomId: BRONZE_ROOM_ID });
    const initial = await roomPromise;
    expect(initial.code).toBe("bronze");
    expect(initial.status).toBe("waiting");

    const finishedPromise = waitFor<GameResult>(socket, "game:finished", (r) => r.roomId === BRONZE_ROOM_ID, 20000);
    const snapshotPromise = waitFor<GameSnapshot | null>(socket, "game:snapshot", (s) => s !== null && s.called.length === 0 && s.joined, 15000);
    const startedPromise = waitFor<{ roomId: string; gameId: string }>(socket, "game:started", (p) => p.roomId === BRONZE_ROOM_ID, 15000);

    // Join during a waiting window (retry if we happened to hit the lock moment).
    let joined = false;
    for (let attempt = 0; attempt < 5 && !joined; attempt++) {
      const errorPromise = waitFor<{ code: string }>(socket, "error:message", () => true, 300).then(
        (e) => e,
        () => null,
      );
      socket.emit("room:join", { roomId: BRONZE_ROOM_ID, cardCount: 1 });
      const err = await errorPromise;
      joined = !err;
    }
    expect(joined).toBe(true);

    const snapshot = await snapshotPromise;
    expect(snapshot).not.toBeNull();
    expect(snapshot?.myCards).toHaveLength(1);
    expect(snapshot?.myCards[0].numbers[2][2]).toBe(0);
    expect(snapshot?.players.filter((p) => p.isBot)).toHaveLength(2);
    expect(snapshot?.players.some((p) => p.name === "Hanna")).toBe(true);
    expect(snapshot?.pot).toBe(30); // 1 human + 2 bots, 10 coins each

    // Too-early claim must be rejected by the server.
    const earlyClaim = waitFor<{ claimType: string; valid: boolean; reason?: string }>(
      socket,
      "claim:result",
      (c) => c.claimType === "line" && c.valid === false,
      5000,
    );
    socket.emit("claim:bingo", { roomId: BRONZE_ROOM_ID, claimType: "line" });
    const early = await earlyClaim;
    expect(early.valid).toBe(false);
    expect(early.reason).toBe("no_completed_line");

    const started = await startedPromise;
    expect(started.gameId).toBe(snapshot?.gameId);

    const result = await finishedPromise;
    // Provable fairness: revealed seed matches the committed hash and the called order.
    expect(result.seedHash).toBe(snapshot?.seedHash);
    expect(sha256Hex(result.seed)).toBe(result.seedHash);
    expect(deriveBallOrder(result.seed).slice(0, result.called.length)).toEqual(result.called);
    expect(result.pot).toBe(30);
    expect(result.winners.length).toBeGreaterThanOrEqual(1);
    const totalPaid = result.winners.reduce((s, w) => s + w.payout, 0);
    expect(totalPaid + result.rake).toBe(result.pot);
    // With bots filling and auto-claiming, at least the full house is always paid.
    expect(result.winners.some((w) => w.claimType === "full_house_win")).toBe(true);

    // Player's balance and ledger are consistent with the result.
    await new Promise((r) => setTimeout(r, 50));
    const me = await request(app.app).get("/api/me").set("Authorization", `Bearer ${player.token}`).expect(200);
    expect(me.body.balance).toBe(10 - 10 + result.myPayout);
    const ledger = await request(app.app).get("/api/wallet/ledger").set("Authorization", `Bearer ${player.token}`).expect(200);
    const types = ledger.body.entries.map((e: { type: string }) => e.type);
    expect(types).toContain("signup_grant");
    expect(types).toContain("buy_in");
    const sum = ledger.body.entries.reduce((s: number, e: { amount: number }) => s + e.amount, 0);
    expect(sum).toBe(me.body.balance);

    // Persisted game row is complete and reproducible.
    const game = await app.db.query<{ status: string; seed: string; seed_hash: string; called_numbers: number[]; pot: number; rake: number }>(
      "SELECT status, seed, seed_hash, called_numbers, pot, rake FROM games WHERE id = $1",
      [result.gameId],
    );
    expect(game.rows[0].status).toBe("finished");
    expect(game.rows[0].seed).toBe(result.seed);
    expect(game.rows[0].seed_hash).toBe(result.seedHash);
    expect(game.rows[0].called_numbers).toEqual(result.called);

    // History + leaderboard endpoints reflect the round.
    const history = await request(app.app).get("/api/me/history").set("Authorization", `Bearer ${player.token}`).expect(200);
    expect(history.body.rows).toHaveLength(1);
    expect(history.body.rows[0]).toMatchObject({ gameId: result.gameId, cardCount: 1, paidAmount: 10 });
    await request(app.app).get("/api/leaderboard").expect(200);
  }, 30000);

  it("rejects joining with an invalid card count or without a token", async () => {
    app = await createTestApp({ INTERMISSION_MS: "60000" });
    const port = await listen(app);
    const player = await login(app, 2002);
    socket = await connectSocket(port, player.token);
    const roomPromise = waitFor<RoomSummary>(socket, "room:update");
    socket.emit("room:subscribe", { roomId: BRONZE_ROOM_ID });
    await roomPromise;

    const tooMany = waitFor<{ code: string }>(socket, "error:message", (e) => e.code === "INVALID_CARD_COUNT", 3000);
    socket.emit("room:join", { roomId: BRONZE_ROOM_ID, cardCount: 9 });
    expect((await tooMany).code).toBe("INVALID_CARD_COUNT");

    const claimErr = waitFor<{ code: string }>(socket, "error:message", (e) => e.code === "GAME_NOT_ACTIVE", 3000);
    socket.emit("claim:bingo", { roomId: BRONZE_ROOM_ID, claimType: "line" });
    expect((await claimErr).code).toBe("GAME_NOT_ACTIVE");

    // Socket without a valid JWT is refused.
    await expect(connectSocket(port, "bad-token")).rejects.toThrow();
  }, 15000);

  it("rewards the referrer once after the referred player completes their first round", async () => {
    app = await createTestApp();
    const port = await listen(app);
    const referrer = await login(app, 2003, { firstName: "Referrer" });
    const referee = await login(app, 2004, { firstName: "Referee", startParam: `ref_${referrer.user.referralCode}` });
    socket = await connectSocket(port, referee.token);
    const roomPromise = waitFor<RoomSummary>(socket, "room:update");
    socket.emit("room:subscribe", { roomId: BRONZE_ROOM_ID });
    await roomPromise;

    const finishedPromise = waitFor<GameResult>(socket, "game:finished", (r) => r.roomId === BRONZE_ROOM_ID, 20000);
    let joined = false;
    for (let attempt = 0; attempt < 5 && !joined; attempt++) {
      const errPromise = waitFor<{ code: string }>(socket, "error:message", () => true, 300).then(
        (e) => e,
        () => null,
      );
      socket.emit("room:join", { roomId: BRONZE_ROOM_ID, cardCount: 1 });
      joined = !(await errPromise);
    }
    expect(joined).toBe(true);
    await finishedPromise;
    await new Promise((r) => setTimeout(r, 100));

    const referrerMe = await request(app.app).get("/api/me").set("Authorization", `Bearer ${referrer.token}`).expect(200);
    // 10 ETB signup grant + 100 ETB referral bonus, both in the Play Wallet (no other games for the referrer).
    expect(referrerMe.body.balance).toBe(110);
    expect(referrerMe.body.playBalance).toBe(110);
    expect(referrerMe.body.mainBalance).toBe(0);
    const ref = await app.db.query<{ status: string }>("SELECT status FROM referrals WHERE referee_id = $1", [referee.user.id]);
    expect(ref.rows[0].status).toBe("rewarded");
  }, 30000);
});

describe("restart recovery", () => {
  it("cancels interrupted rounds and refunds human buy-ins on engine start", async () => {
    const db = new PGliteDb();
    await migrate(db);
    const userId = randomUUID();
    const now = new Date();
    await db.query(
      `INSERT INTO users (id, telegram_id, first_name, referral_code, created_at, last_seen_at) VALUES ($1, 3001, 'Crash Victim', 'CRASH001', $2, $2)`,
      [userId, now],
    );
    await db.query("INSERT INTO wallets (user_id, balance, updated_at) VALUES ($1, 400, $2)", [userId, now]);
    const gameId = randomUUID();
    await db.query(
      `INSERT INTO games (id, room_id, status, seed_hash, called_numbers, pot, started_at) VALUES ($1, $2, 'calling', 'hash', '{5,9}', 100, $3)`,
      [gameId, BRONZE_ROOM_ID, now],
    );
    await db.query(
      `INSERT INTO game_players (game_id, player_key, user_id, display_name, card_count, paid_amount, payout) VALUES ($1, $2, $3, 'Crash Victim', 1, 100, 0)`,
      [gameId, userId, userId],
    );

    const engine = new GameEngine(db, testConfig({ INTERMISSION_MS: "60000" }));
    await engine.start();
    engine.stop();

    const wallet = await db.query<{ balance: number }>("SELECT balance FROM wallets WHERE user_id = $1", [userId]);
    expect(wallet.rows[0].balance).toBe(500);
    const game = await db.query<{ status: string }>("SELECT status FROM games WHERE id = $1", [gameId]);
    expect(game.rows[0].status).toBe("cancelled");
    const ledger = await db.query<{ type: string; amount: number }>("SELECT type, amount FROM ledger_entries WHERE wallet_id = $1", [userId]);
    expect(ledger.rows).toEqual([{ type: "refund", amount: 100 }]);
    await db.close();
  });
});

describe("admin + room endpoints", () => {
  it("serves room summaries with live status and countdown", async () => {
    app = await createTestApp({ INTERMISSION_MS: "60000" });
    const res = await request(app.app).get("/api/rooms").expect(200);
    expect(res.body.rooms).toHaveLength(3);
    expect(res.body.rooms.map((r: RoomSummary) => r.code)).toEqual(["bronze", "silver", "gold"]);
    const bronze = res.body.rooms[0] as RoomSummary;
    expect(bronze.status).toBe("waiting");
    expect(bronze.countdownMs).toBeGreaterThan(0);
    expect(bronze.cardPrice).toBe(10);

    const admin = await login(app, ADMIN_TELEGRAM_ID);
    const players = await login(app, 4001);
    const adjust = await request(app.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ targetTelegramId: 4001, amount: 40, reason: "test", idempotencyKey: "rooms-test" })
      .expect(200);
    expect(adjust.body.balance).toBe(50);
    expect(players.balance).toBe(10);
  });
});
