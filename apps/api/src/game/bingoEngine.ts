import { randomUUID } from "node:crypto";
import {
  BALL_MAX,
  BINGO_STAKES,
  CARTELA_COUNT,
  MAX_CARTELAS_PER_PLAYER,
  findWinningPatterns,
  generateCartela,
  houseFeeFor,
  marksFromCalled,
  prizePoolFor,
  type BingoActionResult,
  type BingoCard,
  type BingoClaimResult,
  type BingoPhase,
  type BingoPlayerView,
  type BingoRoundState,
  type BingoStake,
  type BingoWinnerView,
  type WalletBalances,
} from "@bingo/shared";
import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { AppError } from "../errors";
import { creditRefund, debitBuyIn, moveCoins } from "../services/wallet";

/**
 * Server-authoritative JAH BINGO game engine.
 *
 * One stake table (Play 10 ETB) runs a continuous loop: registration
 * (countdown + up to three cartela reservations per player) -> live (random
 * calls every ~3-4s; the first complete pattern wins the Derash) -> finished
 * (result pause + winner screen) -> next registration.
 *
 * Everything that touches ETB balances or results is persisted in Postgres/PGlite:
 * buy-ins are debited atomically when registration closes, payouts are
 * credited with idempotency keys, and an interrupted round is cancelled and
 * refunded on the next boot.
 */

export interface BingoEngineHooks {
  /** Broadcast personalized snapshots for one stake table to its watchers. */
  tableChanged(stake: BingoStake): void;
  /** A player's wallet balances changed (buy-in debit, win credit, refund). */
  walletUpdated(userId: string, wallet: WalletBalances): void;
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
  return value === 10;
}

export interface BingoEngineOptions {
  registrationMs?: number;
  callMinMs?: number;
  callMaxMs?: number;
  finishedMs?: number;
  botClaimMs?: number;
  /** How long other players may still claim a completed line after the first Bingo. */
  claimWindowMs?: number;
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
  cartelas: number[];
}

interface Reservation {
  name: string;
  cartelas: number[];
}

interface WinnerRt {
  userId: string | null;
  name: string;
  cartela: number | null;
  pattern: string;
  prize: number;
}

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
  reservations: Map<string, Reservation>;
  players: PlayerRt[];
  leftUserIds: Set<string>;
  /** Prize pool paid to winners: gross stakes minus the 20% app fee. */
  derash: number;
  /** App profit kept from this round's stakes (20% of gross stakes). */
  rake: number;
  /** Every winner of the finished round (shared Derash split between them). */
  winners: WinnerRt[];
  /** True while calls are frozen and additional valid claims are collected. */
  claiming: boolean;
  pendingWinners: WinnerRt[];
  claimPromise: Promise<WinnerRt[]> | null;
  resolveClaim: ((winners: WinnerRt[]) => void) | null;
  locking: boolean;
  finishing: boolean;
  phaseTimer: NodeJS.Timeout | null;
  callTimer: NodeJS.Timeout | null;
  botTimer: NodeJS.Timeout | null;
  claimTimer: NodeJS.Timeout | null;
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
  private readonly claimWindowMs: number;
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
    this.claimWindowMs = Math.max(
      0,
      options.claimWindowMs ?? Math.min(1_200, Math.max(250, this.botClaimMs)),
    );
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
        rake: 0,
        winners: [],
        claiming: false,
        pendingWinners: [],
        claimPromise: null,
        resolveClaim: null,
        locking: false,
        finishing: false,
        phaseTimer: null,
        callTimer: null,
        botTimer: null,
        claimTimer: null,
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
      table.claiming = false;
      table.pendingWinners = [];
      this.resolveClaimWaiters(table, []);
    }
  }

  /** Refund and cancel any round left unfinished by a crash / restart. */
  private async recoverInterruptedRounds(): Promise<void> {
    const stale = await this.db.query<{ id: string; phase: string }>(
      "SELECT id, phase FROM bingo_rounds WHERE phase IN ('registration', 'live')",
    );
    for (const round of stale.rows) {
      if (round.phase === "live") {
        const entries = await this.db.query<{ user_id: string; cartela: number; stake: number; status: string }>(
          "SELECT user_id, cartela, stake, status FROM bingo_entries WHERE round_id = $1",
          [round.id],
        );
        for (const entry of entries.rows) {
          if (entry.status !== "joined") continue;
          try {
            await creditRefund(this.db, {
              userId: entry.user_id,
              amount: Number(entry.stake),
              idempotencyKey: `bingo:${round.id}:refund:${entry.user_id}:${entry.cartela}`,
              gameId: round.id,
              metadata: { reason: "server_restart", cartela: entry.cartela },
            });
          } catch (err) {
            console.error("[bingo] refund on recovery failed", round.id, entry.user_id, entry.cartela, err);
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
          "UPDATE bingo_rounds SET phase = 'finished', finished_at = $1, derash = 0, rake = 0, winner_name = COALESCE(winner_name, 'Round cancelled') WHERE id = $2 AND phase IN ('registration', 'live')",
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
    if (table.claimTimer) clearTimeout(table.claimTimer);
    table.phaseTimer = null;
    table.callTimer = null;
    table.botTimer = null;
    table.claimTimer = null;
  }

  private resolveClaimWaiters(table: TableRt, winners: WinnerRt[]): void {
    const resolve = table.resolveClaim;
    table.resolveClaim = null;
    table.claimPromise = null;
    resolve?.(winners);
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
    table.rake = 0;
    table.winners = [];
    table.claiming = false;
    table.pendingWinners = [];
    this.resolveClaimWaiters(table, []);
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

    const reservations = Array.from(table.reservations.entries())
      .map(([userId, value]) => ({ userId, ...value }))
      .filter((entry) => entry.cartelas.length > 0);
    const accepted: PlayerRt[] = [];
    const wallets: { userId: string; wallet: WalletBalances }[] = [];

    for (const entry of reservations) {
      const totalStake = table.stake * entry.cartelas.length;
      try {
        // Entry fees are taken from the Play Wallet first, then the Main Wallet.
        const move = await debitBuyIn(this.db, {
          userId: entry.userId,
          amount: totalStake,
          idempotencyKey: `bingo:${table.roundId}:buyin:${entry.userId}`,
          gameId: table.roundId,
          metadata: { code: table.code, cartelas: entry.cartelas, stake: table.stake },
        });
        accepted.push({ userId: entry.userId, name: entry.name, cartelas: [...entry.cartelas] });
        wallets.push({ userId: entry.userId, wallet: move });
      } catch (err) {
        if (err instanceof AppError && err.code === "INSUFFICIENT_FUNDS") {
          this.hooks.notifyUser(
            entry.userId,
            "INSUFFICIENT_FUNDS",
            `Not enough ETB to join this round. Top up your Play Wallet and try the next round.`,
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
        await creditRefund(this.db, {
          userId: player.userId,
          amount: table.stake * player.cartelas.length,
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
    const totalCartelas = accepted.reduce((sum, player) => sum + player.cartelas.length, 0) + table.bots.length;
    const grossStake = totalCartelas * table.stake;
    // App profit: 20% (2 ETB out of every 10 ETB stake). The rest is the Derash.
    table.rake = houseFeeFor(grossStake);
    table.derash = prizePoolFor(grossStake);
    table.liveStartedAt = this.now();
    table.phase = "live";
    table.called = [];
    table.calledSet = new Set();
    table.winners = [];
    table.claiming = false;
    table.pendingWinners = [];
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
            "UPDATE bingo_rounds SET phase = 'live', live_started_at = $1, derash = $2, rake = $3 WHERE id = $4",
            [new Date(table.liveStartedAt as number), table.derash, table.rake, table.roundId],
          );
          for (const player of accepted) {
            for (const cartela of player.cartelas) {
              await tx.query(
                `INSERT INTO bingo_entries (round_id, user_id, cartela, stake, status, joined_at)
                 VALUES ($1, $2, $3, $4, 'joined', $5)
                 ON CONFLICT (round_id, user_id, cartela) DO NOTHING`,
                [table.roundId, player.userId, cartela, table.stake, new Date(table.liveStartedAt as number)],
              );
            }
          }
        });
        break;
      } catch (err) {
        console.error(`[bingo] persist live start attempt ${attempt} failed`, table.roundId, err);
        if (attempt < 3) await new Promise<void>((resolve) => setTimeout(resolve, 150 * attempt));
      }
    }

    for (const wallet of wallets) this.hooks.walletUpdated(wallet.userId, wallet.wallet);
    this.hooks.tableChanged(table.stake);
    this.scheduleCall(table);
  }

  private callDelay(): number {
    return Math.round(this.callMinMs + this.rng() * (this.callMaxMs - this.callMinMs));
  }

  private scheduleCall(table: TableRt): void {
    if (!this.running || table.phase !== "live" || table.finishing || table.claiming) return;
    if (table.callTimer) clearTimeout(table.callTimer);
    table.callTimer = setTimeout(() => {
      table.callTimer = null;
      this.callNext(table);
    }, this.callDelay());
  }

  private callNext(table: TableRt): void {
    if (!this.running || table.phase !== "live" || table.finishing || table.locking || table.claiming) return;
    if (table.called.length >= BALL_MAX) {
      // If a bot already completed a line, let its claim timer finish the
      // round. Otherwise nobody claimed the exhausted board -> refund.
      if (!table.botTimer) {
        void this.finishRound(table).catch((err) => console.error("[bingo] finish (board exhausted) failed", err));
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
      // Win condition is one complete pattern: a bot claims as soon as it
      // completes any row, column, diagonal or all four corners (FREE centre counts).
      const claimed = table.bots
        .map((bot) => ({
          bot,
          patterns: findWinningPatterns(marksFromCalled(this.cardFor(bot.cartela), table.calledSet)),
        }))
        .find((entry) => entry.patterns.length > 0);
      if (claimed) {
        table.botTimer = setTimeout(() => {
          table.botTimer = null;
          if (table.phase !== "live" || table.finishing || table.claiming) return;
          this.beginClaimWindow(table, null);
        }, this.botClaimMs);
      }
    }

    this.hooks.tableChanged(table.stake);
    this.scheduleCall(table);
  }

  // ------------------------------------------------------------------- finishing

  /**
   * Freeze the draw and open a short claim window. The triggering player (if
   * any) is listed first, followed by every bot whose cartela already has a
   * completed line. Further players with a valid line may claim until the
   * window closes, after which the Derash is split between all winners.
   */
  private beginClaimWindow(table: TableRt, trigger: WinnerRt | null): void {
    if (!this.running || table.phase !== "live" || table.finishing || table.claiming) return;

    const pending: WinnerRt[] = [];
    if (trigger) pending.push(trigger);

    for (const bot of table.bots) {
      const patterns = findWinningPatterns(marksFromCalled(this.cardFor(bot.cartela), table.calledSet));
      if (patterns.length === 0) continue;
      if (pending.some((entry) => entry.userId === null && entry.cartela === bot.cartela)) continue;
      pending.push({
        userId: null,
        name: bot.name,
        cartela: bot.cartela,
        pattern: patterns[0].label,
        prize: 0,
      });
    }

    if (pending.length === 0) return;
    table.claiming = true;
    table.pendingWinners = pending;
    if (table.callTimer) {
      clearTimeout(table.callTimer);
      table.callTimer = null;
    }
    if (table.botTimer) {
      clearTimeout(table.botTimer);
      table.botTimer = null;
    }
    table.claimPromise = new Promise<WinnerRt[]>((resolve) => {
      table.resolveClaim = resolve;
    });
    table.claimTimer = setTimeout(() => {
      table.claimTimer = null;
      void this.finalizeClaimWindow(table);
    }, this.claimWindowMs);
  }

  private async finalizeClaimWindow(table: TableRt): Promise<void> {
    if (table.finishing || table.phase !== "live" || !table.claiming) return;
    table.claiming = false;
    if (table.claimTimer) {
      clearTimeout(table.claimTimer);
      table.claimTimer = null;
    }
    const pending = table.pendingWinners;
    table.pendingWinners = [];
    await this.settleRound(table, this.distributePrizes(table.derash, pending));
  }

  /** Split the Derash between winners; any indivisible remainder goes to the earliest claim. */
  private distributePrizes(derash: number, entries: WinnerRt[]): WinnerRt[] {
    const unique: WinnerRt[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      const key = `${entry.userId ?? "bot"}:${entry.cartela ?? "?"}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(entry);
    }
    if (unique.length === 0) return [];
    const base = Math.floor(derash / unique.length);
    const remainder = derash - base * unique.length;
    return unique.map((entry, index) => ({
      ...entry,
      prize: base + (index < remainder ? 1 : 0),
    }));
  }

  /** Board exhausted with no pending line: settle with no winners (refund). */
  private async finishRound(table: TableRt): Promise<{ winners: WinnerRt[] }> {
    return this.settleRound(table, []);
  }

  private async settleRound(table: TableRt, winners: WinnerRt[]): Promise<{ winners: WinnerRt[] }> {
    if (table.finishing || table.phase !== "live") return { winners: [] };
    table.finishing = true;
    table.claiming = false;
    table.pendingWinners = [];
    this.clearTimers(table);

    const finishedAt = this.now();
    table.phase = "finished";
    table.finishedAt = finishedAt;
    table.winners = winners;
    const primary = winners[0] ?? null;
    const called = [...table.called];
    let walletUpdates: { userId: string; wallet: WalletBalances }[] = [];
    let settled = false;

    // The ledger writes are idempotent, so a transient database error can be
    // retried safely without paying a winner twice.
    for (let attempt = 1; attempt <= 3 && !settled; attempt += 1) {
      const pending: { userId: string; wallet: WalletBalances }[] = [];
      try {
        await this.db.transaction(async (tx) => {
          const now = new Date(finishedAt);
          // Refunded no-winner rounds keep zero app fee; the fee is only kept on settled rounds.
          const rake = winners.length > 0 ? table.rake : 0;
          await tx.query(
            `UPDATE bingo_rounds
             SET phase = 'finished', finished_at = $1, called_numbers = $2, derash = $3, rake = $4,
                 winner_user_id = $5, winner_name = $6, winner_cartela = $7, winner_pattern = $8, winner_prize = $9
             WHERE id = $10`,
            [
              now,
              called,
              table.derash,
              rake,
              primary?.userId ?? null,
              primary?.name ?? null,
              primary?.cartela ?? null,
              primary?.pattern ?? null,
              primary?.prize ?? 0,
              table.roundId,
            ],
          );

          // Finalize every entry that is still active.
          await tx.query(
            "UPDATE bingo_entries SET status = 'lost', finished_at = $1 WHERE round_id = $2 AND status = 'joined'",
            [now, table.roundId],
          );

          if (winners.length > 0) {
            for (const winner of winners) {
              if (!winner.userId || winner.cartela === null) {
                // A bot winner takes its share of the Derash: human entries
                // were already marked lost above and their buy-ins are kept.
                continue;
              }
              // Only the winning cartela is marked won; any other cartela the
              // same player held stays lost.
              await tx.query(
                "UPDATE bingo_entries SET status = 'won', prize = $1, pattern = $2, finished_at = $3 WHERE round_id = $4 AND user_id = $5 AND cartela = $6",
                [winner.prize, winner.pattern, now, table.roundId, winner.userId, winner.cartela],
              );
              if (winner.prize <= 0) continue;
              // Bingo winnings always go to the withdrawable Main Wallet.
              const move = await moveCoins(tx, {
                userId: winner.userId,
                type: "line_win",
                amount: winner.prize,
                idempotencyKey: `bingo:${table.roundId}:win:${winner.userId}:${winner.cartela}`,
                walletKind: "main",
                gameId: table.roundId,
                metadata: { code: table.code, cartela: winner.cartela, pattern: winner.pattern },
              });
              pending.push({ userId: winner.userId, wallet: move });
            }
          } else {
            // Nobody claimed: refund the players who were still in the round,
            // restoring each player's original Play/Main buy-in split.
            for (const player of table.players) {
              if (table.leftUserIds.has(player.userId)) continue;
              const move = await creditRefund(tx, {
                userId: player.userId,
                amount: table.stake * player.cartelas.length,
                idempotencyKey: `bingo:${table.roundId}:refund:${player.userId}`,
                gameId: table.roundId,
                metadata: { code: table.code, reason: "no_winner" },
              });
              pending.push({ userId: player.userId, wallet: move });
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
    this.resolveClaimWaiters(table, winners);

    if (!this.running) return { winners };

    for (const update of walletUpdates) this.hooks.walletUpdated(update.userId, update.wallet);
    this.hooks.tableChanged(table.stake);

    table.phaseTimer = setTimeout(() => {
      table.phaseTimer = null;
      void this.startRegistration(table).catch((err) => console.error("[bingo] next registration failed", err));
    }, this.finishedMs);

    return { winners };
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
      return { ok: false, code: "INVALID_CARTELA", reason: `Choose a cartela between 1 and ${CARTELA_COUNT}.` };
    }

    // Selecting a cartela the player already holds toggles it off (no balance check needed).
    const initial = table.reservations.get(userId);
    if (initial?.cartelas.includes(cartela)) {
      const next = initial.cartelas.filter((c) => c !== cartela);
      if (next.length === 0) table.reservations.delete(userId);
      else table.reservations.set(userId, { name: initial.name || name || "Player", cartelas: next });
      this.hooks.tableChanged(stake);
      return { ok: true };
    }

    // Check the wallet before reserving so a low-balance player is blocked now,
    // instead of reserving a cartela and being dropped when the round starts.
    const wallet = await this.db.query<{ balance: number; play_balance: number }>(
      "SELECT balance, play_balance FROM wallets WHERE user_id = $1",
      [userId],
    );
    const available = wallet.rows[0]
      ? Number(wallet.rows[0].balance) + Number(wallet.rows[0].play_balance)
      : 0;

    // Re-check table state after the async wallet lookup.
    if (table.phase !== "registration" || table.locking) {
      return { ok: false, code: "REGISTRATION_CLOSED", reason: "Cartela selection for this round is closed." };
    }
    if (table.botCartelas.has(cartela)) {
      return { ok: false, code: "CARTELA_TAKEN", reason: `Cartela #${cartela} is already taken by another player.` };
    }
    for (const [otherId, reservation] of table.reservations) {
      if (otherId !== userId && reservation.cartelas.includes(cartela)) {
        return { ok: false, code: "CARTELA_TAKEN", reason: `Cartela #${cartela} was just taken by another player.` };
      }
    }

    const existing = table.reservations.get(userId);
    const current = existing?.cartelas ?? [];
    if (current.includes(cartela)) return { ok: true };

    if (current.length >= MAX_CARTELAS_PER_PLAYER) {
      return {
        ok: false,
        code: "MAX_CARTELAS",
        reason: `You can select up to ${MAX_CARTELAS_PER_PLAYER} cartelas per round.`,
      };
    }

    const cartelasAfter = current.length + 1;
    const needed = cartelasAfter * table.stake;
    if (available < needed) {
      return {
        ok: false,
        code: "INSUFFICIENT_FUNDS",
        reason: `Low balance: ${cartelasAfter} cartela${cartelasAfter === 1 ? "" : "s"} ${
          cartelasAfter === 1 ? "costs" : "cost"
        } ${needed} ETB but your wallet has ${available} ETB. Top up in the Wallet tab.`,
      };
    }

    table.reservations.set(userId, {
      name: name || existing?.name || "Player",
      cartelas: [...current, cartela],
    });
    this.hooks.tableChanged(stake);
    return { ok: true };
  }

  async claimBingo(userId: string, stake: BingoStake, pattern?: string, cartela?: number): Promise<BingoClaimResult> {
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

    // Prefer the cartela the client claims with, but only if the player owns it.
    const candidates =
      cartela !== undefined && player.cartelas.includes(cartela) ? [cartela] : player.cartelas;
    let winningCartela: number | null = null;
    let winningPatterns: ReturnType<typeof findWinningPatterns> = [];
    for (const c of candidates) {
      const patterns = findWinningPatterns(marksFromCalled(this.cardFor(c), table.calledSet));
      if (patterns.length > 0) {
        winningCartela = c;
        winningPatterns = patterns;
        break;
      }
    }
    if (winningCartela === null) {
      return { ok: false, code: "NO_BINGO", reason: "Not a Bingo yet — complete a row, column, diagonal or all four corners!" };
    }
    const matched = (pattern ? winningPatterns.find((p) => p.label === pattern) : undefined) ?? winningPatterns[0];
    const claimEntry: WinnerRt = {
      userId,
      name: player.name,
      cartela: winningCartela,
      pattern: matched.label,
      prize: 0,
    };

    if (!table.claiming) {
      this.beginClaimWindow(table, claimEntry);
    } else if (
      !table.pendingWinners.some((entry) => entry.userId === userId && entry.cartela === winningCartela)
    ) {
      // Another player's claim opened the window: this simultaneous line joins
      // the winner list and shares the Derash.
      table.pendingWinners.push(claimEntry);
    }

    const outcome = table.claimPromise;
    if (!outcome) {
      return { ok: false, code: "CLAIM_FAILED", reason: "Could not claim Bingo. Please try again." };
    }
    const winners = await outcome;
    const mine = winners.find((entry) => entry.userId === userId && entry.cartela === winningCartela);
    if (!mine) {
      return { ok: false, code: "CLAIM_FAILED", reason: "Could not claim Bingo. Please try again." };
    }
    return { ok: true, prize: mine.prize, pattern: mine.pattern };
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
        playerCartelas: [],
        nextRoundAt: null,
        derash: 0,
        winner: null,
        winners: [],
      };
    }

    const takenCartelas: Record<number, string> = {};
    if (table.phase === "registration") {
      for (const [cartela, name] of table.botCartelas) takenCartelas[cartela] = name;
      for (const [otherId, reservation] of table.reservations) {
        if (otherId === userId) continue;
        for (const cartela of reservation.cartelas) takenCartelas[cartela] = reservation.name;
      }
    } else {
      for (const bot of table.bots) takenCartelas[bot.cartela] = bot.name;
      for (const player of table.players) {
        if (player.userId === userId) continue;
        for (const cartela of player.cartelas) takenCartelas[cartela] = player.name;
      }
    }

    const players: BingoPlayerView[] =
      table.phase === "registration"
        ? []
        : [
            ...table.players.flatMap((p) =>
              p.cartelas.map((cartela) => ({
                id: `${p.userId}:${cartela}`,
                name: p.name,
                cartela,
                isYou: p.userId === userId,
              })),
            ),
            ...table.bots.map((bot) => ({ id: `bot:${bot.cartela}`, name: bot.name, cartela: bot.cartela, isYou: false })),
          ];

    let playerCartelas: number[] = [];
    if (table.phase === "registration") {
      playerCartelas = [...(table.reservations.get(userId)?.cartelas ?? [])];
    } else if (!table.leftUserIds.has(userId)) {
      playerCartelas = [...(table.players.find((p) => p.userId === userId)?.cartelas ?? [])];
    }

    const winners: BingoWinnerView[] = table.winners.map((entry) => ({
      kind: entry.userId !== null && entry.userId === userId ? "you" : "other",
      name: entry.name,
      cartela: entry.cartela,
      pattern: entry.pattern,
      prize: entry.prize,
    }));
    const winner: BingoWinnerView | null = winners[0] ?? null;

    const nextRoundAt =
      table.phase === "finished" && table.finishedAt !== null ? table.finishedAt + this.finishedMs : null;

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
      playerCartelas,
      nextRoundAt,
      derash: table.derash,
      winner,
      winners,
    };
  }
}
