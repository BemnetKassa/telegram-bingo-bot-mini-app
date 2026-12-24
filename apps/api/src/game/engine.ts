import { randomUUID } from "node:crypto";
import {
  BALL_COUNT,
  computePayouts,
  countCompletedLines,
  deriveBallOrder,
  generateCardFor,
  hasFullHouse,
  randomSeed,
  sha256Hex,
  type BingoCard,
  type ClaimResult,
  type ClaimType,
  type GameResult,
  type GameSnapshot,
  type GameWinnerView,
  type QueueState,
  type RoomSummary,
  type RoomPhase,
  type WalletBalances,
} from "@bingo/shared";
import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { AppError, errorPayload } from "../errors";
import { creditRefund, debitBuyIn, moveCoins } from "../services/wallet";

function walletEvent(wallet: WalletBalances): WalletBalances {
  return { balance: wallet.balance, playBalance: wallet.playBalance, mainBalance: wallet.mainBalance };
}

export interface EngineHooks {
  emitRoom(roomId: string, event: string, payload: unknown): void;
  emitUser(userId: string, event: string, payload: unknown): void;
  /** Unique user ids currently subscribed to a room channel. */
  subscribers(roomId: string): string[];
}

const NOOP_HOOKS: EngineHooks = {
  emitRoom: () => undefined,
  emitUser: () => undefined,
  subscribers: () => [],
};

const BOT_NAMES = ["Ames", "Kalkidan", "Dawit", "Selam", "Hanna", "Yonas", "Marta", "Bereket"];

interface RoomRow {
  id: string;
  code: string;
  name: string;
  buy_in: number;
  card_price: number;
  min_players: number;
  max_players: number;
  max_cards_per_player: number;
  call_interval_ms: number;
  intermission_ms: number;
  line_share_bps: number;
  rake_bps: number;
  bot_fill: number;
  is_active: boolean;
  sort_order: number;
}

interface QueueEntry {
  userId: string;
  name: string;
  cardCount: number;
}

interface PlayerRt {
  key: string;
  userId: string | null;
  name: string;
  isBot: boolean;
  cards: BingoCard[];
  paid: number;
  claimedLine: boolean;
}

interface ActiveGameRt {
  id: string;
  room: RoomRow;
  seed: string;
  seedHash: string;
  ballOrder: number[];
  called: number[];
  calledSet: Set<number>;
  pot: number;
  startedAt: number;
  players: Map<string, PlayerRt>;
  lineWinnerKey: string | null;
  callTimer: NodeJS.Timeout | null;
  botTimers: Set<NodeJS.Timeout>;
  scheduled: Set<string>;
  nextCallAt: number;
  finishing: boolean;
}

interface RoomRt {
  room: RoomRow;
  phase: RoomPhase;
  queue: Map<string, QueueEntry>;
  active: ActiveGameRt | null;
  timer: NodeJS.Timeout | null;
  countdownEndsAt: number | null;
}

/**
 * Server-authoritative bingo room engine.
 *
 * - Rooms run a continuous loop: waiting (countdown, joins accepted) -> calling
 *   -> finished -> waiting ...
 * - Every round commits to a seed hash before the first ball and reveals the
 *   seed when the round ends. Balls and cards are derived from that seed.
 * - Buy-ins are debited when the round locks; payouts are credited atomically
 *   with idempotency keys so retries can never double-pay.
 * - Bots (flagged, configurable per room) fill rooms at low traffic and claim
 *   automatically with human-like delays.
 */
export class GameEngine {
  private readonly rooms = new Map<string, RoomRt>();
  private hooks: EngineHooks = NOOP_HOOKS;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
  ) {}

  setHooks(hooks: EngineHooks): void {
    this.hooks = hooks;
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.recoverInterruptedGames();
    const rooms = await this.db.query<RoomRow>("SELECT * FROM rooms WHERE is_active = TRUE ORDER BY sort_order, code");
    for (const row of rooms.rows) {
      this.rooms.set(row.id, { room: row, phase: "waiting", queue: new Map(), active: null, timer: null, countdownEndsAt: null });
    }
    for (const rt of this.rooms.values()) this.startWaiting(rt);
  }

  stop(): void {
    this.running = false;
    for (const rt of this.rooms.values()) {
      this.clearRoomTimer(rt);
      if (rt.active) {
        if (rt.active.callTimer) clearTimeout(rt.active.callTimer);
        for (const t of rt.active.botTimers) clearTimeout(t);
        rt.active.botTimers.clear();
        rt.active.finishing = true;
      }
    }
  }

  /** Any round left unfinished by a crash/restart is cancelled and refunded at boot. */
  private async recoverInterruptedGames(): Promise<void> {
    const stale = await this.db.query<{ id: string }>("SELECT id FROM games WHERE status IN ('calling', 'starting')");
    for (const game of stale.rows) {
      const players = await this.db.query<{ player_key: string; user_id: string | null; paid_amount: number }>(
        "SELECT player_key, user_id, paid_amount FROM game_players WHERE game_id = $1",
        [game.id],
      );
      for (const p of players.rows) {
        if (!p.user_id || Number(p.paid_amount) <= 0) continue;
        await creditRefund(this.db, {
          userId: p.user_id,
          amount: Number(p.paid_amount),
          idempotencyKey: `refund:${game.id}:${p.player_key}`,
          gameId: game.id,
          metadata: { reason: "server_restart" },
        }).catch((err) => console.error("[engine] refund on recovery failed", game.id, err));
      }
      await this.db.query("UPDATE games SET status = 'cancelled', ended_at = $1 WHERE id = $2", [new Date(), game.id]);
    }
  }

  private timings(room: RoomRow): { callIntervalMs: number; intermissionMs: number } {
    return {
      callIntervalMs: this.config.callIntervalMs ?? room.call_interval_ms,
      intermissionMs: this.config.intermissionMs ?? room.intermission_ms,
    };
  }

  private clearRoomTimer(rt: RoomRt): void {
    if (rt.timer) {
      clearTimeout(rt.timer);
      rt.timer = null;
    }
  }

  private startWaiting(rt: RoomRt): void {
    if (!this.running) return;
    this.clearRoomTimer(rt);
    rt.phase = "waiting";
    rt.active = null;
    rt.queue = new Map();
    const { intermissionMs } = this.timings(rt.room);
    rt.countdownEndsAt = Date.now() + intermissionMs;
    rt.timer = setTimeout(() => {
      rt.timer = null;
      this.startRound(rt).catch((err) => console.error("[engine] startRound failed", err));
    }, intermissionMs);
    this.broadcastRoom(rt);
  }

  // -------------------------------------------------------------------------
  // Round lifecycle
  // -------------------------------------------------------------------------

  private async startRound(rt: RoomRt): Promise<void> {
    if (!this.running || rt.phase !== "waiting") return;
    const room = rt.room;
    const entries = Array.from(rt.queue.values());
    rt.queue = new Map();
    rt.countdownEndsAt = null;
    if (entries.length === 0) {
      this.startWaiting(rt);
      return;
    }

    const gameId = randomUUID();
    const seed = randomSeed();
    const seedHash = sha256Hex(seed);
    const ballOrder = deriveBallOrder(seed);
    const startedAt = Date.now();
    const players = new Map<string, PlayerRt>();
    const walletUpdates: { userId: string; wallet: WalletBalances }[] = [];

    for (const entry of entries) {
      const paid = entry.cardCount * room.card_price;
      try {
        // Entry fees are taken from the Play Wallet first, then the Main Wallet.
        const move = await debitBuyIn(this.db, {
          userId: entry.userId,
          amount: paid,
          idempotencyKey: `buyin:${gameId}:${entry.userId}`,
          gameId,
        });
        walletUpdates.push({ userId: entry.userId, wallet: move });
      } catch (err) {
        this.hooks.emitUser(entry.userId, "error:message", errorPayload(err));
        continue;
      }
      const cards = Array.from({ length: entry.cardCount }, (_, i) => generateCardFor(seed, entry.userId, i));
      players.set(entry.userId, { key: entry.userId, userId: entry.userId, name: entry.name || "Player", isBot: false, cards, paid, claimedLine: false });
    }

    for (const entry of entries) {
      this.hooks.emitUser(entry.userId, "queue:state", {
        roomId: room.id,
        joined: false,
        cardCount: 0,
        cost: 0,
      } satisfies QueueState);
    }

    if (players.size === 0) {
      this.startWaiting(rt);
      return;
    }

    // Bots fill the room when at least one human is seated.
    const humans = players.size;
    const botCount = Math.min(room.bot_fill, room.max_players - humans);
    for (let i = 0; i < botCount; i++) {
      const key = `bot:${i + 1}`;
      const name = BOT_NAMES[i % BOT_NAMES.length];
      players.set(key, {
        key,
        userId: null,
        name,
        isBot: true,
        cards: [generateCardFor(seed, key, 0)],
        paid: room.card_price,
        claimedLine: false,
      });
    }

    const pot = Array.from(players.values()).reduce((sum, p) => sum + p.paid, 0);

    await this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO games (id, room_id, status, seed, seed_hash, called_numbers, pot, rake, started_at)
         VALUES ($1, $2, 'calling', $3, $4, '{}', $5, 0, $6)`,
        [gameId, room.id, seed, seedHash, pot, new Date(startedAt)],
      );
      for (const p of players.values()) {
        await tx.query(
          `INSERT INTO game_players (game_id, player_key, user_id, display_name, is_bot, card_count, paid_amount, payout)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 0)`,
          [gameId, p.key, p.userId, p.name, p.isBot, p.cards.length, p.paid],
        );
        for (let i = 0; i < p.cards.length; i++) {
          await tx.query(
            `INSERT INTO cards (id, game_id, player_key, user_id, is_bot, card_index, numbers)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [randomUUID(), gameId, p.key, p.userId, p.isBot, i, JSON.stringify(p.cards[i])],
          );
        }
      }
    });

    const { callIntervalMs } = this.timings(room);
    const active: ActiveGameRt = {
      id: gameId,
      room,
      seed,
      seedHash,
      ballOrder,
      called: [],
      calledSet: new Set(),
      pot,
      startedAt,
      players,
      lineWinnerKey: null,
      callTimer: null,
      botTimers: new Set(),
      scheduled: new Set(),
      nextCallAt: startedAt + callIntervalMs,
      finishing: false,
    };
    rt.active = active;
    rt.phase = "calling";

    for (const u of walletUpdates) this.hooks.emitUser(u.userId, "wallet:update", walletEvent(u.wallet));
    this.hooks.emitRoom(room.id, "game:started", { roomId: room.id, gameId });
    this.sendSnapshots(rt);
    this.broadcastRoom(rt);
    this.scheduleNextCall(rt, active);
  }

  private scheduleNextCall(rt: RoomRt, active: ActiveGameRt): void {
    const { callIntervalMs } = this.timings(active.room);
    active.nextCallAt = Date.now() + callIntervalMs;
    active.callTimer = setTimeout(() => {
      active.callTimer = null;
      this.callerTick(rt, active.id).catch((err) => console.error("[engine] callerTick failed", err));
    }, callIntervalMs);
  }

  private async callerTick(rt: RoomRt, gameId: string): Promise<void> {
    const active = rt.active;
    if (!this.running || !active || active.id !== gameId || active.finishing) return;

    const number = active.ballOrder[active.called.length];
    if (number === undefined) return;
    active.called.push(number);
    active.calledSet.add(number);

    const { callIntervalMs } = this.timings(active.room);
    const calledCopy = [...active.called];
    active.nextCallAt = Date.now() + callIntervalMs;

    await this.db
      .query("UPDATE games SET called_numbers = $1 WHERE id = $2", [calledCopy, gameId])
      .catch((err) => console.error("[engine] persist called numbers failed", err));

    this.hooks.emitRoom(active.room.id, "number:called", {
      roomId: active.room.id,
      gameId,
      number,
      called: calledCopy,
      countdownMs: callIntervalMs,
    });

    if (active.finishing) return;
    this.scheduleBotClaims(rt, active);

    if (active.called.length < BALL_COUNT) {
      this.scheduleNextCall(rt, active);
    } else {
      // Board exhausted: give humans a short grace window, then settle (refunds if nobody claimed).
      const t = setTimeout(() => {
        active.botTimers.delete(t);
        if (rt.active === active && !active.finishing) {
          this.finishRound(rt, active, { fullHouseWinnerKey: null, lineWinnerKey: active.lineWinnerKey }).catch((err) =>
            console.error("[engine] settlement failed", err),
          );
        }
      }, Math.max(1500, callIntervalMs * 2));
      active.botTimers.add(t);
    }
  }

  private scheduleBotClaims(rt: RoomRt, active: ActiveGameRt): void {
    if (active.finishing) return;
    for (const p of active.players.values()) {
      if (!p.isBot || active.finishing) continue;
      const fullKey = `${p.key}:full_house`;
      const lineKey = `${p.key}:line`;
      if (!active.scheduled.has(fullKey) && p.cards.some((c) => hasFullHouse(c, active.calledSet))) {
        active.scheduled.add(fullKey);
        const delay = 250 + Math.floor(Math.random() * 500);
        const t = setTimeout(() => {
          active.botTimers.delete(t);
          this.botClaim(rt, active.id, p.key, "full_house").catch((err) => console.error("[engine] bot claim failed", err));
        }, delay);
        active.botTimers.add(t);
      } else if (
        active.lineWinnerKey === null &&
        !p.claimedLine &&
        !active.scheduled.has(lineKey) &&
        p.cards.some((c) => countCompletedLines(c, active.calledSet) > 0)
      ) {
        active.scheduled.add(lineKey);
        const delay = 500 + Math.floor(Math.random() * 700);
        const t = setTimeout(() => {
          active.botTimers.delete(t);
          this.botClaim(rt, active.id, p.key, "line").catch((err) => console.error("[engine] bot claim failed", err));
        }, delay);
        active.botTimers.add(t);
      }
    }
  }

  private async botClaim(rt: RoomRt, gameId: string, playerKey: string, claimType: ClaimType): Promise<void> {
    const active = rt.active;
    if (!active || active.id !== gameId || active.finishing) return;
    if (claimType === "line" && active.lineWinnerKey !== null) return;
    const player = active.players.get(playerKey);
    if (!player) return;
    await this.processClaim(rt, active, player, claimType);
  }

  // -------------------------------------------------------------------------
  // Claims
  // -------------------------------------------------------------------------

  private async recordClaim(active: ActiveGameRt, player: PlayerRt, claimType: ClaimType, status: "valid" | "rejected", reason: string | null): Promise<void> {
    await this.db
      .query(
        `INSERT INTO claims (id, game_id, player_key, user_id, card_id, claim_type, status, reason)
         VALUES ($1, $2, $3, $4, NULL, $5, $6, $7)`,
        [randomUUID(), active.id, player.key, player.userId, claimType, status, reason],
      )
      .catch((err) => console.error("[engine] record claim failed", err));
  }

  private async processClaim(rt: RoomRt, active: ActiveGameRt, player: PlayerRt, claimType: ClaimType): Promise<ClaimResult> {
    const base = { gameId: active.id, playerKey: player.key, name: player.name, claimType };

    const reject = async (reason: string): Promise<ClaimResult> => {
      await this.recordClaim(active, player, claimType, "rejected", reason);
      const result: ClaimResult = { ...base, valid: false, reason };
      this.hooks.emitRoom(rt.room.id, "claim:result", result);
      return result;
    };

    if (active.finishing) return reject("game_finishing");

    const cardIndex =
      claimType === "line"
        ? player.cards.findIndex((c) => countCompletedLines(c, active.calledSet) > 0)
        : player.cards.findIndex((c) => hasFullHouse(c, active.calledSet));
    if (cardIndex < 0) return reject(claimType === "line" ? "no_completed_line" : "no_full_house");

    if (claimType === "line") {
      if (active.lineWinnerKey !== null) return reject("line_already_won");
      if (player.claimedLine) return reject("already_claimed_line");
      // Reserve the line synchronously before any await.
      active.lineWinnerKey = player.key;
      player.claimedLine = true;
      await this.recordClaim(active, player, claimType, "valid", null);
      const result: ClaimResult = { ...base, valid: true };
      this.hooks.emitRoom(rt.room.id, "claim:result", result);
      return result;
    }

    // Full house: reserve the finish synchronously, then settle the round.
    active.finishing = true;
    await this.recordClaim(active, player, claimType, "valid", null);
    const payouts = await this.finishRound(rt, active, { fullHouseWinnerKey: player.key, lineWinnerKey: active.lineWinnerKey });
    const result: ClaimResult = { ...base, valid: true, payout: payouts.get(player.key) ?? 0 };
    this.hooks.emitRoom(rt.room.id, "claim:result", result);
    return result;
  }

  async claimBingo(userId: string, roomId: string, claimType: ClaimType): Promise<ClaimResult> {
    const rt = this.rooms.get(roomId);
    const active = rt?.active;
    if (!rt || !active || rt.phase !== "calling") throw new AppError("GAME_NOT_ACTIVE", "No active round in this room", 409);
    if (claimType !== "line" && claimType !== "full_house") throw new AppError("VALIDATION", "Invalid claim type");
    if (active.finishing) throw new AppError("GAME_FINISHING", "The round is finishing", 409);
    const player = active.players.get(userId);
    if (!player) throw new AppError("NOT_PLAYER", "You are not playing this round", 400);
    return this.processClaim(rt, active, player, claimType);
  }

  private async finishRound(
    rt: RoomRt,
    active: ActiveGameRt,
    opts: { fullHouseWinnerKey: string | null; lineWinnerKey: string | null },
  ): Promise<Map<string, number>> {
    active.finishing = true;
    if (active.callTimer) {
      clearTimeout(active.callTimer);
      active.callTimer = null;
    }
    for (const t of active.botTimers) clearTimeout(t);
    active.botTimers.clear();

    const room = active.room;
    const lineWinner = opts.lineWinnerKey ? (active.players.get(opts.lineWinnerKey) ?? null) : null;
    const fullHouseWinner = opts.fullHouseWinnerKey ? (active.players.get(opts.fullHouseWinnerKey) ?? null) : null;
    const payout = computePayouts({
      pot: active.pot,
      rule: { lineShareBps: room.line_share_bps, rakeBps: room.rake_bps },
      lineWinner: lineWinner?.key ?? null,
      fullHouseWinner: fullHouseWinner?.key ?? null,
    });

    const payoutsByKey = new Map<string, number>();
    for (const entry of payout.payouts) {
      payoutsByKey.set(entry.userId, (payoutsByKey.get(entry.userId) ?? 0) + entry.amount);
    }

    const walletUpdates: { userId: string; wallet: WalletBalances }[] = [];
    try {
      await this.db.transaction(async (tx) => {
        const now = new Date();
        await tx.query(
          `UPDATE games SET status = 'finished', seed = $1, called_numbers = $2, rake = $3, ended_at = $4, winner_user_id = $5 WHERE id = $6`,
          [active.seed, [...active.called], payout.rake, now, fullHouseWinner?.userId ?? null, active.id],
        );

        for (const entry of payout.payouts) {
          const p = active.players.get(entry.userId);
          if (!p) continue;
          await tx.query("UPDATE game_players SET payout = $1 WHERE game_id = $2 AND player_key = $3", [entry.amount, active.id, p.key]);
          if (p.userId) {
            // Winnings always go to the withdrawable Main Wallet.
            const move = await moveCoins(tx, {
              userId: p.userId,
              type: entry.type,
              amount: entry.amount,
              idempotencyKey: `payout:${active.id}:${p.key}:${entry.type}`,
              walletKind: "main",
              gameId: active.id,
              metadata: { playerKey: p.key },
            });
            walletUpdates.push({ userId: p.userId, wallet: move });
          }
        }

        if (payout.payouts.length === 0) {
          // Nobody won: refund every human buy-in back to its original wallets.
          for (const p of active.players.values()) {
            if (!p.userId || p.paid <= 0) continue;
            const move = await creditRefund(tx, {
              userId: p.userId,
              amount: p.paid,
              idempotencyKey: `refund:${active.id}:${p.key}`,
              gameId: active.id,
              metadata: { reason: "no_winner" },
            });
            walletUpdates.push({ userId: p.userId, wallet: move });
          }
        }

        // Referral reward: a referee's first finished paid round qualifies the referrer once.
        // Referral credit is Play Wallet bonus (usable for games, not withdrawable).
        for (const p of active.players.values()) {
          if (!p.userId) continue;
          const ref = await tx.query<{ id: string; referrer_id: string }>(
            "SELECT id, referrer_id FROM referrals WHERE referee_id = $1 AND status = 'pending'",
            [p.userId],
          );
          if (ref.rows.length > 0 && this.config.referralBonus > 0) {
            const r = ref.rows[0];
            const move = await moveCoins(tx, {
              userId: r.referrer_id,
              type: "referral_bonus",
              amount: this.config.referralBonus,
              idempotencyKey: `referral:${r.id}`,
              walletKind: "play",
              metadata: { refereeId: p.userId },
            });
            await tx.query("UPDATE referrals SET status = 'rewarded', rewarded_ledger_id = $1 WHERE id = $2", [move.entryId, r.id]);
            walletUpdates.push({ userId: r.referrer_id, wallet: move });
          }
        }
      });
    } catch (err) {
      console.error("[engine] failed to finalize game", active.id, err);
    }

    const winners: GameWinnerView[] = payout.payouts
      .map((entry) => {
        const p = active.players.get(entry.userId);
        if (!p) return null;
        return { key: p.key, name: p.name, isBot: p.isBot, payout: entry.amount, claimType: entry.type };
      })
      .filter((w): w is GameWinnerView => w !== null);

    const baseResult = {
      gameId: active.id,
      roomId: room.id,
      seed: active.seed,
      seedHash: active.seedHash,
      called: [...active.called],
      pot: active.pot,
      rake: payout.rake,
      winners,
    };

    for (const userId of this.hooks.subscribers(room.id)) {
      const result: GameResult = { ...baseResult, myPayout: payoutsByKey.get(userId) ?? 0 };
      this.hooks.emitUser(userId, "game:finished", result);
    }
    for (const u of walletUpdates) this.hooks.emitUser(u.userId, "wallet:update", walletEvent(u.wallet));

    rt.active = null;
    rt.phase = "waiting";
    if (this.running) this.startWaiting(rt);
    else this.broadcastRoom(rt);
    return payoutsByKey;
  }

  // -------------------------------------------------------------------------
  // Player-facing API
  // -------------------------------------------------------------------------

  async joinRoom(userId: string, name: string, roomId: string, cardCount: number): Promise<RoomSummary> {
    const rt = this.rooms.get(roomId);
    if (!rt) throw new AppError("ROOM_NOT_FOUND", "Room not found", 404);
    if (rt.phase !== "waiting") throw new AppError("ROOM_NOT_WAITING", "Round in progress — wait for the next one", 409);
    if (!Number.isInteger(cardCount) || cardCount < 1 || cardCount > rt.room.max_cards_per_player) {
      throw new AppError("INVALID_CARD_COUNT", `Choose between 1 and ${rt.room.max_cards_per_player} cards`);
    }
    const existing = rt.queue.get(userId);
    if (!existing && rt.queue.size >= rt.room.max_players) throw new AppError("ROOM_FULL", "Room is full", 409);

    const cost = cardCount * rt.room.card_price;
    const wallet = await this.db.query<{ balance: number; play_balance: number }>(
      "SELECT balance, play_balance FROM wallets WHERE user_id = $1",
      [userId],
    );
    if (wallet.rows.length === 0) throw new AppError("WALLET_NOT_FOUND", "Wallet not found", 404);
    const total = Number(wallet.rows[0].balance) + Number(wallet.rows[0].play_balance ?? 0);
    if (total < cost) {
      throw new AppError("INSUFFICIENT_FUNDS", `You need ${cost} coins to buy ${cardCount} card(s)`);
    }

    rt.queue.set(userId, { userId, name: name || "Player", cardCount });
    this.emitQueueState(rt, userId);
    this.broadcastRoom(rt);
    return this.summary(rt);
  }

  async leaveRoom(userId: string, roomId: string): Promise<RoomSummary> {
    const rt = this.rooms.get(roomId);
    if (!rt) throw new AppError("ROOM_NOT_FOUND", "Room not found", 404);
    rt.queue.delete(userId);
    this.emitQueueState(rt, userId);
    this.broadcastRoom(rt);
    return this.summary(rt);
  }

  /** Current waiting-queue membership for one user in one room. */
  queueState(roomId: string, userId: string): QueueState | null {
    const rt = this.rooms.get(roomId);
    if (!rt) return null;
    const entry = rt.queue.get(userId);
    return {
      roomId,
      joined: Boolean(entry),
      cardCount: entry?.cardCount ?? 0,
      cost: (entry?.cardCount ?? 0) * rt.room.card_price,
    };
  }

  private emitQueueState(rt: RoomRt, userId: string): void {
    const state = this.queueState(rt.room.id, userId);
    if (state) this.hooks.emitUser(userId, "queue:state", state);
  }

  getSnapshot(roomId: string, userId: string): GameSnapshot | null {
    const rt = this.rooms.get(roomId);
    const active = rt?.active;
    if (!rt || !active) return null;
    const player = active.players.get(userId);
    const lineWinner = active.lineWinnerKey ? active.players.get(active.lineWinnerKey) : null;
    return {
      gameId: active.id,
      roomId,
      called: [...active.called],
      seedHash: active.seedHash,
      startedAt: new Date(active.startedAt).toISOString(),
      pot: active.pot,
      cardPrice: active.room.card_price,
      lineShareBps: active.room.line_share_bps,
      rakeBps: active.room.rake_bps,
      players: Array.from(active.players.values()).map((p) => ({ key: p.key, name: p.name, isBot: p.isBot, cardCount: p.cards.length })),
      myCards: player ? player.cards.map((numbers, index) => ({ index, numbers: numbers.map((row) => [...row]) })) : [],
      joined: Boolean(player),
      lineWinnerName: lineWinner?.name ?? null,
      countdownMs: Math.max(0, active.nextCallAt - Date.now()),
    };
  }

  listRooms(): RoomSummary[] {
    return Array.from(this.rooms.values()).map((rt) => this.summary(rt));
  }

  getRoomSummary(roomId: string): RoomSummary | null {
    const rt = this.rooms.get(roomId);
    return rt ? this.summary(rt) : null;
  }

  private summary(rt: RoomRt): RoomSummary {
    const room = rt.room;
    const { callIntervalMs, intermissionMs } = this.timings(room);
    const waiting = rt.phase === "waiting";
    const active = rt.active;
    const queuePot = Array.from(rt.queue.values()).reduce((sum, e) => sum + e.cardCount * room.card_price, 0);
    return {
      id: room.id,
      code: room.code,
      name: room.name,
      buyIn: room.buy_in,
      cardPrice: room.card_price,
      minPlayers: room.min_players,
      maxPlayers: room.max_players,
      maxCardsPerPlayer: room.max_cards_per_player,
      callIntervalMs,
      intermissionMs,
      lineShareBps: room.line_share_bps,
      rakeBps: room.rake_bps,
      status: rt.phase,
      players: waiting ? rt.queue.size : (active?.players.size ?? 0),
      countdownMs: waiting && rt.countdownEndsAt !== null ? Math.max(0, rt.countdownEndsAt - Date.now()) : null,
      pot: waiting ? queuePot : (active?.pot ?? 0),
      liveGameId: active?.id ?? null,
    };
  }

  private broadcastRoom(rt: RoomRt): void {
    this.hooks.emitRoom(rt.room.id, "room:update", this.summary(rt));
  }

  private sendSnapshots(rt: RoomRt): void {
    for (const userId of this.hooks.subscribers(rt.room.id)) {
      this.hooks.emitUser(userId, "game:snapshot", this.getSnapshot(rt.room.id, userId));
    }
  }
}
