import { randomUUID } from "node:crypto";
import {
  BALL_MAX,
  BINGO_STAKES,
  CARTELA_COUNT,
  findWinningPatterns,
  generateCartela,
  isFullHouse,
  marksFromCalled,
  type BingoActionResult,
  type BingoCard,
  type BingoClaimResult,
  type BingoPhase,
  type BingoPlayerView,
  type BingoRoundState,
  type BingoStake,
  type BingoWinnerView,
} from "@bingo/shared";
import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { AppError } from "../errors";
import { moveCoins } from "../services/wallet";

/**
 * Server-authoritative 433Bingo game engine.
 *
 * Two independent stake tables (Play 10 / Play 20) run a continuous loop per
 * table: registration (countdown + cartela reservations) -> live (random calls
 * every ~3-4s, humans claim lines/columns/diagonals/corners, bots claim full
 * houses) -> finished (result pause) -> next registration.
 *
 * Everything that touches coins or results is persisted in Postgres/PGlite:
 * buy-ins are debited atomically when registration closes, payouts are
 * credited with idempotency keys, and an interrupted round is cancelled and
 * refunded on the next boot.
 */

export interface BingoEngineHooks {
  /** Broadcast personalized snapshots for one stake table to its watchers. */
  tableChanged(stake: BingoStake): void;
  /** A player's wallet balance changed (buy-in debit, win credit, refund). */
  walletUpdated(userId: string, balance: number): void;
  /** Private error for one player (e.g. insufficient funds when the round locks). */
  notifyUser(userId: string, code: string, message: string): void;
}

const NOOP_HOOKS: BingoEngineHooks = {
  tableChanged: () => undefined,
  walletUpdated: () => undefined,
  notifyUser: () => undefined,
};

const BOT_NAMES = [
  "Abebe", "Sara", "Dawit", "Hanna", "Yonas", "Marta", "Kalkidan", "Bereket", "Selam", "Nahom",
  "Meron", "Henok", "Tsion", "Samuel", "Bethel", "Ermias", "Lidya", "Biniam", "Eden", "Fikru",
  "Genet", "Robel", "Mahlet", "Tewodros", "Rahel", "Dagmawi", "Tigist", "Yared", "Mulu", "Kidist",
];

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function isBingoStake(value: unknown): value is BingoStake {
  return value === 10 || value === 20;
}

export interface BingoEngineOptions {
  registrationMs?: number;
  callMinMs?: number;
  callMaxMs?: number;
  finishedMs?: number;
  botClaimMs?: number;
  botMin?: number;
  botMax?: number;
  rng?: () => number;
  now?: () => number;
}

interface BotRt {
  name: string;
  cartela: number;
}

interface PlayerRt {
  userId: string;
  name: string;
  cartela: number;
}

interface WinnerRt {
  userId: string | null;
  name: string;
  cartela: number | null;
  pattern: string;
  prize: number;
}

type WinnerSpec =
  | { kind: "user"; userId: string; pattern: string }
  | { kind: "bot"; bot: BotRt }
  | null;

interface TableRt {
  stake: BingoStake;
  roundId: string;
  roundNo: number;
  code: string;
  phase: BingoPhase;
  registrationEndsAt: number;
  liveStartedAt: number | null;
  finishedAt: number | null;
  called: number[];
  calledSet: Set<number>;
  bots: BotRt[];
  botCartelas: Map<number, string>;
  reservations: Map<string, { name: string; cartela: number }>;
  players: PlayerRt[];
  leftUserIds: Set<string>;
  derash: number;
  winner: WinnerRt | null;
  locking: boolean;
  finishing: boolean;
  phaseTimer: NodeJS.Timeout | null;
  callTimer: NodeJS.Timeout | null;
  botTimer: NodeJS.Timeout | null;
}

export class BingoEngine {
  private readonly tables = new Map<BingoStake, TableRt>();
  private readonly usedCodes = new Set<string>();
  private readonly cardCache = new Map<number, BingoCard>();
  private hooks: BingoEngineHooks = NOOP_HOOKS;
  private running = false;

  private readonly registrationMs: number;
  private readonly callMinMs: number;
  private readonly callMaxMs: number;
  private readonly finishedMs: number;
  private readonly botClaimMs: number;
  private readonly botMin: number;
  private readonly botMax: number;
  private readonly rng: () => number;
  private readonly now: () => number;

  constructor(
    private readonly db: Db,
    config: AppConfig,
    options: BingoEngineOptions = {},
  ) {
    this.registrationMs = options.registrationMs ?? config.bingoRegistrationMs;
    const fallbackMin = config.callIntervalMs ?? 3000;
    const fallbackMax = config.callIntervalMs ?? 4000;
    const callMinMs = options.callMinMs ?? config.bingoCallMinMs ?? fallbackMin;
    this.callMinMs = Math.max(5, callMinMs);
    this.callMaxMs = Math.max(this.callMinMs, options.callMaxMs ?? config.bingoCallMaxMs ?? fallbackMax);
    this.finishedMs = options.finishedMs ?? config.bingoFinishedMs ?? config.intermissionMs ?? 8000;
    this.botClaimMs =
      options.botClaimMs ??
      config.bingoBotClaimMs ??
      Math.min(1500, Math.max(25, Math.round((this.callMinMs + this.callMaxMs) / 3)));
    this.botMin = Math.max(0, options.botMin ?? config.bingoBotMin);
    this.botMax = Math.max(this.botMin, options.botMax ?? config.bingoBotMax);
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? (() => Date.now());
  }

  setHooks(hooks: BingoEngineHooks): void {
    this.hooks = hooks;
  }

  // ------------------------------------------------------------------ lifecycle

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.recoverInterruptedRounds();

    // Make sure freshly generated round codes never collide with historical rows.
    const existingCodes = await this.db.query<{ code: string }>("SELECT code FROM bingo_rounds");
    for (const row of existingCodes.rows) this.usedCodes.add(row.code);

    for (const stake of BINGO_STAKES) {
      const maxRow = await this.db.query<{ max: number | string | null }>(
        "SELECT MAX(round_no) AS max FROM bingo_rounds WHERE stake = $1",
        [stake],
      );
      const table: TableRt = {
        stake,
        roundId: "",
        roundNo: Number(maxRow.rows[0]?.max ?? 0),
        code: "",
        phase: "registration",
        registrationEndsAt: this.now(),
        liveStartedAt: null,
        finishedAt: null,
        called: [],
        calledSet: new Set(),
        bots: [],
        botCartelas: new Map(),
        reservations: new Map(),
        players: [],
        leftUserIds: new Set(),
        derash: 0,
        winner: null,
        locking: false,
        finishing: false,
        phaseTimer: null,
        callTimer: null,
        botTimer: null,
      };
      this.tables.set(stake, table);
    }

    for (const stake of BINGO_STAKES) {
      await this.startRegistration(this.tables.get(stake)!);
    }
  }

  stop(): void {
    this.running = false;
    for (const table of this.tables.values()) {
      this.clearTimers(table);
      table.finishing = true;
    }
  }

  /** Refund and cancel any round left unfinished by a crash / restart. */
  private async recoverInterruptedRounds(): Promise<void> {
    const stale = await this.db.query<{ id: string; phase: string }>(
      "SELECT id, phase FROM bingo_rounds WHERE phase IN ('registration', 'live')",
    );
    for (const round of stale.rows) {
      if (round.phase === "live") {
        const entries = await this.db.query<{ user_id: string; stake: number; status: string }>(
          "SELECT user_id, stake, status FROM bingo_entries WHERE round_id = $1",
          [round.id],
        );
        for (const entry of entries.rows) {
          if (entry.status !== "joined") continue;
          try {
            await moveCoins(this.db, {
              userId: entry.user_id,
              type: "refund",
              amount: Number(entry.stake),
              idempotencyKey: `bingo:${round.id}:refund:${entry.user_id}`,
              gameId: round.id,
              metadata: { reason: "server_restart" },
            });
          } catch (err) {
            console.error("[bingo] refund on recovery failed", round.id, entry.user_id, err);
          }
        }
      }
      const now = new Date();
      await this.db.transaction(async (tx) => {
        await tx.query(
          "UPDATE bingo_entries SET status = CASE WHEN status = 'joined' THEN 'lost' ELSE status END, finished_at = COALESCE(finished_at, $1) WHERE round_id = $2",
          [now, round.id],
        );
        await tx.query(
          "UPDATE bingo_rounds SET phase = 'finished', finished_at = $1, winner_name = COALESCE(winner_name, 'Round cancelled') WHERE id = $2 AND phase IN ('registration', 'live')",
          [now, round.id],
        );
      });
    }
  }

  // ---------------------------------------------------------------- table clock

  private clearTimers(table: TableRt): void {
    if (table.phaseTimer) clearTimeout(table.phaseTimer);
    if (table.callTimer) clearTimeout(table.callTimer);
    if (table.botTimer) clearTimeout(table.botTimer);
    table.phaseTimer = null;
    table.callTimer = null;
    table.botTimer = null;
  }

  private makeCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let suffix = "";
      for (let i = 0; i < 6; i += 1) {
        suffix += ID_ALPHABET[Math.floor(this.rng() * ID_ALPHABET.length)];
      }
      const code = `BB${suffix}`;
      if (!this.usedCodes.has(code)) {
        this.usedCodes.add(code);
        return code;
      }
    }
    const fallback = `BB${Date.now().toString(36).toUpperCase().slice(-6).padStart(6, "0")}`;
    this.usedCodes.add(fallback);
    return fallback;
  }

  private shuffled<T>(items: readonly T[]): T[] {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  private pickBots(): BotRt[] {
    const count = Math.min(CARTELA_COUNT, this.botMin + Math.floor(this.rng() * (this.botMax - this.botMin + 1)));
    const cartelas = this.shuffled(Array.from({ length: CARTELA_COUNT }, (_, i) => i + 1));
    return Array.from({ length: count }, (_, i) => ({
      name: BOT_NAMES[i % BOT_NAMES.length],
      cartela: cartelas[i],
    }));
  }

  private cardFor(cartela: number): BingoCard {
    let card = this.cardCache.get(cartela);
    if (!card) {
      card = generateCartela(cartela);
      this.cardCache.set(cartela, card);
    }
    return card;
  }

  private async startRegistration(table: TableRt): Promise<void> {
    if (!this.running) return;
    this.clearTimers(table);
    table.roundId = randomUUID();
    table.roundNo += 1;
    table.code = this.makeCode();
    table.phase = "registration";
    table.registrationEndsAt = this.now() + this.registrationMs;
    table.liveStartedAt = null;
    table.finishedAt = null;
    table.called = [];
    table.calledSet = new Set();
    table.reservations.clear();
    table.players = [];
    table.leftUserIds.clear();
    table.derash = 0;
    table.winner = null;
    table.locking = false;
    table.finishing = false;
    table.bots = this.pickBots();
    table.botCartelas = new Map(table.bots.map((bot) => [bot.cartela, bot.name]));

    // Registration inserts are idempotent (ON CONFLICT DO NOTHING) so a
    // transient network reset can be retried without duplicating the round.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await this.db.query(
          `INSERT INTO bingo_rounds (id, code, stake, round_no, phase, registration_ends_at, created_at)
           VALUES ($1, $2, $3, $4, 'registration', $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [table.roundId, table.code, table.stake, table.roundNo, new Date(table.registrationEndsAt), new Date(this.now())],
        );
        break;
      } catch (err) {
        console.error(`[bingo] persist registration attempt ${attempt} failed`, table.stake, table.roundNo, err);
        if (attempt < 3) await new Promise<void>((resolve) => setTimeout(resolve, 150 * attempt));
      }
    }
    if (!this.running) return;

    const delay = Math.max(0, table.registrationEndsAt - this.now());
    table.phaseTimer = setTimeout(() => {
      table.phaseTimer = null;
      void this.startLive(table).catch((err) => console.error("[bingo] startLive failed", err));
    }, delay);
    this.hooks.tableChanged(table.stake);
  }

  private async startLive(table: TableRt): Promise<void> {
    if (!this.running || table.phase !== "registration" || table.locking) return;
    table.locking = true;
    if (table.phaseTimer) {
      clearTimeout(table.phaseTimer);
      table.phaseTimer = null;
    }

    const reservations = Array.from(table.reservations.entries()).map(([userId, value]) => ({ userId, ...value }));
    const accepted: PlayerRt[] = [];
    const wallets: { userId: string; balance: number }[] = [];

    for (const entry of reservations) {
      try {
        const move = await moveCoins(this.db, {
          userId: entry.userId,
          type: "buy_in",
          amount: -table.stake,
          idempotencyKey: `bingo:${table.roundId}:buyin:${entry.userId}`,
          gameId: table.roundId,
          metadata: { code: table.code, cartela: entry.cartela, stake: table.stake },
        });
        accepted.push({ userId: entry.userId, name: entry.name, cartela: entry.cartela });
        wallets.push({ userId: entry.userId, balance: move.balance });
      } catch (err) {
        if (err instanceof AppError && err.code === "INSUFFICIENT_FUNDS") {
          this.hooks.notifyUser(
            entry.userId,
            "INSUFFICIENT_FUNDS",
            "Not enough coins to join this round. Top up your wallet and try the next round.",
          );
        } else {
          console.error("[bingo] buy-in failed", table.roundId, entry.userId, err);
          this.hooks.notifyUser(entry.userId, "JOIN_FAILED", "Could not join the round. Please try again.");
        }
      }
    }

    if (!this.running) {
      // Server stopping mid-lock: return the coins that were just debited.
      for (const player of accepted) {
        await moveCoins(this.db, {
          userId: player.userId,
          type: "refund",
          amount: table.stake,
          idempotencyKey: `bingo:${table.roundId}:refund:${player.userId}`,
          gameId: table.roundId,
          metadata: { reason: "server_stop" },
        }).catch((err) => console.error("[bingo] stop refund failed", err));
      }
      return;
    }

    table.locking = false;
    table.reservations.clear();
    table.players = accepted;
    table.leftUserIds.clear();
    table.derash = (accepted.length + table.bots.length) * table.stake;
    table.liveStartedAt = this.now();
    table.liveStartedAt = table.liveStartedAt;
    table.phase = "live";
    table.called = [];
    table.calledSet = new Set();
    table.winner = null;
    table.finishing = false;

    if (table.botTimer) {
      clearTimeout(table.botTimer);
      table.botTimer = null;
    }

    // Retry the live-start persistence on transient connection errors. The
    // UPDATE is idempotent and entries use ON CONFLICT DO NOTHING, so a retry
    // after an ambiguous commit cannot duplicate rows.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await this.db.transaction(async (tx) => {
          await tx.query(
            "UPDATE bingo_rounds SET phase = 'live', live_started_at = $1, derash = $2 WHERE id = $3",
            [new Date(table.liveStartedAt as number), table.derash, table.roundId],
          );
          for (const player of accepted) {
            await tx.query(
              `INSERT INTO bingo_entries (round_id, user_id, cartela, stake, status, joined_at)
               VALUES ($1, $2, $3, $4, 'joined', $5)
               ON CONFLICT (round_id, user_id) DO NOTHING`,
              [table.roundId, player.userId, player.cartela, table.stake, new Date(table.liveStartedAt as number)],
            );
          }
        });
        break;
      } catch (err) {
        console.error(`[bingo] persist live start attempt ${attempt} failed`, table.roundId, err);
        if (attempt < 3) await new Promise<void>((resolve) => setTimeout(resolve, 150 * attempt));
      }
    }

    for (const wallet of wallets) this.hooks.walletUpdated(wallet.userId, wallet.balance);
    this.hooks.tableChanged(table.stake);
    this.scheduleCall(table);
  }

  private callDelay(): number {
    return Math.round(this.callMinMs + this.rng() * (this.callMaxMs - this.callMinMs));
  }

  private scheduleCall(table: TableRt): void {
    if (!this.running || table.phase !== "live" || table.finishing) return;
    if (table.callTimer) clearTimeout(table.callTimer);
    table.callTimer = setTimeout(() => {
      table.callTimer = null;
      this.callNext(table);
    }, this.callDelay());
  }

  private callNext(table: TableRt): void {
    if (!this.running || table.phase !== "live" || table.finishing || table.locking) return;
    if (table.called.length >= BALL_MAX) {
      // If a bot already completed a full house, let its claim timer finish
      // the round. Otherwise nobody claimed the exhausted board -> refund.
      if (!table.botTimer) {
        void this.finishRound(table, null).catch((err) => console.error("[bingo] finish (board exhausted) failed", err));
      }
      return;
    }

    const remaining: number[] = [];
    for (let n = 1; n <= BALL_MAX; n += 1) {
      if (!table.calledSet.has(n)) remaining.push(n);
    }
    const pick = remaining[Math.floor(this.rng() * remaining.length)];
    table.called.push(pick);
    table.calledSet.add(pick);

    if (!table.botTimer) {
      const fullHouseBot = table.bots.find((bot) => isFullHouse(marksFromCalled(this.cardFor(bot.cartela), table.calledSet)));
      if (fullHouseBot) {
        table.botTimer = setTimeout(() => {
          table.botTimer = null;
          if (table.phase !== "live" || table.finishing) return;
          void this.finishRound(table, { kind: "bot", bot: fullHouseBot }).catch((err) =>
            console.error("[bingo] bot finish failed", err),
          );
        }, this.botClaimMs);
      }
    }

    this.hooks.tableChanged(table.stake);
    this.scheduleCall(table);
  }

  // ------------------------------------------------------------------- finishing

  private async finishRound(table: TableRt, spec: WinnerSpec): Promise<{ winner: WinnerRt | null }> {
    if (table.finishing || table.phase !== "live") return { winner: null };
    table.finishing = true;
    this.clearTimers(table);

    const finishedAt = this.now();
    let winner: WinnerRt | null = null;

    if (spec?.kind === "user") {
      const player = table.players.find((p) => p.userId === spec.userId);
      if (player) {
        winner = {
          userId: player.userId,
          name: player.name,
          cartela: player.cartela,
          pattern: spec.pattern,
          prize: table.derash,
        };
      }
    } else if (spec?.kind === "bot") {
      winner = {
        userId: null,
        name: spec.bot.name,
        cartela: spec.bot.cartela,
        pattern: "Full House",
        prize: table.derash,
      };
    }

    table.phase = "finished";
    table.finishedAt = finishedAt;
    table.winner = winner;
    const called = [...table.called];
    let walletUpdates: { userId: string; balance: number }[] = [];
    let settled = false;

    // The ledger writes are idempotent, so a transient database error can be
    // retried safely without paying a winner twice.
    for (let attempt = 1; attempt <= 3 && !settled; attempt += 1) {
      const pending: { userId: string; balance: number }[] = [];
      try {
        await this.db.transaction(async (tx) => {
          const now = new Date(finishedAt);
          await tx.query(
            `UPDATE bingo_rounds
             SET phase = 'finished', finished_at = $1, called_numbers = $2, derash = $3,
                 winner_user_id = $4, winner_name = $5, winner_cartela = $6, winner_pattern = $7, winner_prize = $8
             WHERE id = $9`,
            [
              now,
              called,
              table.derash,
              winner?.userId ?? null,
              winner?.name ?? null,
              winner?.cartela ?? null,
              winner?.pattern ?? null,
              winner?.prize ?? 0,
              table.roundId,
            ],
          );

          // Finalize every entry that is still active.
          await tx.query(
            "UPDATE bingo_entries SET status = 'lost', finished_at = $1 WHERE round_id = $2 AND status = 'joined'",
            [now, table.roundId],
          );

          if (winner) {
            if (winner.userId) {
              await tx.query(
                "UPDATE bingo_entries SET status = 'won', prize = $1, pattern = $2, finished_at = $3 WHERE round_id = $4 AND user_id = $5",
                [winner.prize, winner.pattern, now, table.roundId, winner.userId],
              );
              const move = await moveCoins(tx, {
                userId: winner.userId,
                type: winner.pattern === "Full House" ? "full_house_win" : "line_win",
                amount: winner.prize,
                idempotencyKey: `bingo:${table.roundId}:win`,
                gameId: table.roundId,
                metadata: { code: table.code, cartela: winner.cartela, pattern: winner.pattern },
              });
              pending.push({ userId: winner.userId, balance: move.balance });
            }
            // A bot winner (userId: null) takes the derash: human entries were
            // already marked lost above and their buy-ins are not refunded.
          } else {
            // Nobody claimed: refund the players who were still in the round.
            for (const player of table.players) {
              if (table.leftUserIds.has(player.userId)) continue;
              const move = await moveCoins(tx, {
                userId: player.userId,
                type: "refund",
                amount: table.stake,
                idempotencyKey: `bingo:${table.roundId}:refund:${player.userId}`,
                gameId: table.roundId,
                metadata: { code: table.code, reason: "no_winner" },
              });
              pending.push({ userId: player.userId, balance: move.balance });
            }
          }
        });
        walletUpdates = pending;
        settled = true;
      } catch (err) {
        console.error(`[bingo] settlement attempt ${attempt} failed`, table.roundId, err);
        if (attempt < 3) await new Promise<void>((resolve) => setTimeout(resolve, 150 * attempt));
      }
    }
    if (!settled) console.error("[bingo] settlement failed permanently", table.roundId);

    if (!this.running) return { winner };

    for (const update of walletUpdates) this.hooks.walletUpdated(update.userId, update.balance);
    this.hooks.tableChanged(table.stake);

    table.phaseTimer = setTimeout(() => {
      table.phaseTimer = null;
      void this.startRegistration(table).catch((err) => console.error("[bingo] next registration failed", err));
    }, this.finishedMs);

    return { winner };
  }

  // --------------------------------------------------------------- player actions

  async selectCartela(
    userId: string,
    name: string,
    stake: BingoStake,
    cartela: number | null,
  ): Promise<BingoActionResult> {
    const table = this.tables.get(stake);
    if (!table) return { ok: false, code: "TABLE_NOT_FOUND", reason: "Table not found." };
    if (table.phase !== "registration" || table.locking) {
      return { ok: false, code: "REGISTRATION_CLOSED", reason: "Cartela selection for this round is closed." };
    }
    if (cartela === null) {
      if (table.reservations.delete(userId)) this.hooks.tableChanged(stake);
      return { ok: true };
    }
    if (!Number.isInteger(cartela) || cartela < 1 || cartela > CARTELA_COUNT) {
      return { ok: false, code: "INVALID_CARTELA", reason: "Choose a cartela between 1 and 120." };
    }
    if (table.botCartelas.has(cartela)) {
      return { ok: false, code: "CARTELA_TAKEN", reason: `Cartela #${cartela} is already taken by another player.` };
    }
    for (const [otherId, reservation] of table.reservations) {
      if (otherId !== userId && reservation.cartela === cartela) {
        return { ok: false, code: "CARTELA_TAKEN", reason: `Cartela #${cartela} was just taken by another player.` };
      }
    }
    if (table.reservations.get(userId)?.cartela === cartela) return { ok: true };
    table.reservations.set(userId, { name: name || "Player", cartela });
    this.hooks.tableChanged(stake);
    return { ok: true };
  }

  async claimBingo(userId: string, stake: BingoStake, pattern?: string): Promise<BingoClaimResult> {
    const table = this.tables.get(stake);
    if (!table) return { ok: false, code: "TABLE_NOT_FOUND", reason: "Table not found." };
    if (table.phase === "finished" || table.finishing) {
      return { ok: false, code: "ROUND_FINISHED", reason: "This round has already finished." };
    }
    if (table.phase !== "live" || table.locking) {
      return { ok: false, code: "NOT_LIVE", reason: "This round is not live yet." };
    }
    if (table.leftUserIds.has(userId)) {
      return { ok: false, code: "LEFT_ROUND", reason: "You already left this round." };
    }
    const player = table.players.find((p) => p.userId === userId);
    if (!player) {
      return { ok: false, code: "NOT_PLAYER", reason: "You are watching this round — join the next one to play." };
    }

    const patterns = findWinningPatterns(marksFromCalled(this.cardFor(player.cartela), table.calledSet));
    if (patterns.length === 0) {
      return { ok: false, code: "NO_BINGO", reason: "Not a Bingo yet — mark more called numbers!" };
    }
    const matched = (pattern ? patterns.find((p) => p.label === pattern) : undefined) ?? patterns[0];
    const result = await this.finishRound(table, { kind: "user", userId, pattern: matched.label });
    if (!result.winner) {
      return { ok: false, code: "CLAIM_FAILED", reason: "Could not claim Bingo. Please try again." };
    }
    return { ok: true, prize: result.winner.prize, pattern: result.winner.pattern };
  }

  async leaveRound(userId: string, stake: BingoStake): Promise<void> {
    const table = this.tables.get(stake);
    if (!table) return;

    if (table.phase === "registration") {
      if (table.reservations.delete(userId)) this.hooks.tableChanged(stake);
      return;
    }
    if (table.phase !== "live" || table.finishing) return;
    if (table.leftUserIds.has(userId) || !table.players.some((p) => p.userId === userId)) return;

    table.leftUserIds.add(userId);
    try {
      await this.db.query(
        "UPDATE bingo_entries SET status = 'left', finished_at = $1 WHERE round_id = $2 AND user_id = $3 AND status = 'joined'",
        [new Date(), table.roundId, userId],
      );
    } catch (err) {
      console.error("[bingo] persist leave failed", table.roundId, userId, err);
    }
    this.hooks.tableChanged(stake);
  }

  // ------------------------------------------------------------------- snapshots

  getRoundState(stake: BingoStake, userId: string): BingoRoundState {
    const table = this.tables.get(stake);
    if (!table) {
      return {
        roundNo: 0,
        gameId: "BB------",
        phase: "registration",
        stake,
        registrationEndsAt: this.now(),
        liveStartedAt: null,
        finishedAt: null,
        called: [],
        takenCartelas: {},
        players: [],
        playerCartela: null,
        derash: 0,
        winner: null,
      };
    }

    const takenCartelas: Record<number, string> = {};
    if (table.phase === "registration") {
      for (const [cartela, name] of table.botCartelas) takenCartelas[cartela] = name;
      for (const [otherId, reservation] of table.reservations) {
        if (otherId !== userId) takenCartelas[reservation.cartela] = reservation.name;
      }
    } else {
      for (const bot of table.bots) takenCartelas[bot.cartela] = bot.name;
      for (const player of table.players) {
        if (player.userId !== userId) takenCartelas[player.cartela] = player.name;
      }
    }

    const players: BingoPlayerView[] =
      table.phase === "registration"
        ? []
        : [
            ...table.players.map((p) => ({ id: p.userId, name: p.name, cartela: p.cartela, isYou: p.userId === userId })),
            ...table.bots.map((bot) => ({ id: `bot:${bot.cartela}`, name: bot.name, cartela: bot.cartela, isYou: false })),
          ];

    let playerCartela: number | null = null;
    if (table.phase === "registration") {
      playerCartela = table.reservations.get(userId)?.cartela ?? null;
    } else if (!table.leftUserIds.has(userId)) {
      playerCartela = table.players.find((p) => p.userId === userId)?.cartela ?? null;
    }

    const winner: BingoWinnerView | null = table.winner
      ? {
          kind: table.winner.userId !== null && table.winner.userId === userId ? "you" : "other",
          name: table.winner.name,
          cartela: table.winner.cartela,
          pattern: table.winner.pattern,
          prize: table.winner.prize,
        }
      : null;

    return {
      roundNo: table.roundNo,
      gameId: table.code,
      phase: table.phase,
      stake,
      registrationEndsAt: table.registrationEndsAt,
      liveStartedAt: table.liveStartedAt,
      finishedAt: table.finishedAt,
      called: [...table.called],
      takenCartelas,
      players,
      playerCartela,
      derash: table.derash,
      winner,
    };
  }
}
