import {
  CARTELA_COUNT,
  findWinningPatterns,
  generateCartela,
  isFullHouse,
  marksFromCalled,
  type BingoCard,
} from "../utils/bingo";

/**
 * Game transport boundary. The UI/store only ever talks to this interface, so
 * the mock loop below can be replaced 1:1 by a Socket.IO / WebSocket client
 * (map server events onto the same RoundState snapshots).
 */

export type Stake = 10 | 20;
export type RoundPhase = "registration" | "live" | "finished";

export interface MockPlayer {
  id: string;
  name: string;
  cartela: number;
  isYou: boolean;
}

export interface RoundWinner {
  kind: "you" | "other";
  name: string;
  cartela: number | null;
  pattern: string;
  prize: number;
}

export interface RoundState {
  roundNo: number;
  gameId: string;
  phase: RoundPhase;
  /** Stake for the upcoming registration window or the current live round. */
  stake: Stake;
  /** Epoch ms when the cartela registration window closes and calls begin. */
  registrationEndsAt: number;
  liveStartedAt: number | null;
  finishedAt: number | null;
  /** Called balls, in call order (1..75). */
  called: number[];
  /** Cartela number -> bot player name for cartelas taken by other players. */
  botCartelas: Record<number, string>;
  players: MockPlayer[];
  /** The current user's joined cartela for this round, if any. */
  playerCartela: number | null;
  /** Prize pool: stake x players in the live round. */
  derash: number;
  winner: RoundWinner | null;
}

export interface ClaimResult {
  ok: boolean;
  prize?: number;
  pattern?: string;
  reason?: string;
}

/** Server-side notification that is not tied to a specific action ack. */
export interface ServiceNotice {
  code: string;
  message: string;
}

export interface GameService {
  getState(): RoundState;
  subscribe(listener: (state: RoundState) => void): () => void;
  /** Authoritative wallet balance pushed by the backend (buy-in/win/refund). */
  subscribeWallet(listener: (balance: number) => void): () => void;
  /** Connection problems and asynchronous server notices. */
  subscribeNotices(listener: (notice: ServiceNotice) => void): () => void;
  /** Choose the stake table (Play 10 / Play 20) to watch and play. */
  setStake(stake: Stake): void;
  /** Select (or clear with null) the user's cartela while registration is open. */
  selectCartela(cartela: number | null): void;
  /** Re-sync the latest cartela availability / round snapshot. */
  refreshTaken(): void;
  /** Claim Bingo on the user's joined cartela (server-validated). */
  claimBingo(pattern: string): Promise<ClaimResult>;
  /** Stop playing the current live round (the round itself keeps running). */
  leaveRound(): void;
  /** Re-fetch the current snapshot (Refresh button). */
  sync(): void;
  dispose(): void;
}

export interface MockGameOptions {
  registrationMs?: number;
  callMinMs?: number;
  callMaxMs?: number;
  finishedMs?: number;
  /** Delay between a bot completing a full house and its Bingo claim. */
  botFinishedMs?: number;
  rng?: () => number;
  now?: () => number;
}

const BOT_NAMES = [
  "Abebe",
  "Sara",
  "Dawit",
  "Hanna",
  "Yonas",
  "Marta",
  "Kalkidan",
  "Bereket",
  "Selam",
  "Nahom",
  "Meron",
  "Henok",
  "Tsion",
  "Samuel",
  "Bethel",
  "Ermias",
  "Lidya",
  "Biniam",
  "Eden",
  "Fikru",
  "Genet",
  "Robel",
  "Mahlet",
  "Tewodros",
  "Rahel",
  "Dagmawi",
  "Tigist",
  "Yared",
  "Mulu",
  "Kidist",
];

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

const DEFAULTS = {
  registrationMs: 45_000,
  callMinMs: 3_000,
  callMaxMs: 4_000,
  finishedMs: 8_000,
  botFinishedMs: 1_500,
};

type Timer = ReturnType<typeof setTimeout> | null;

export class MockGameService implements GameService {
  private state: RoundState;
  private listeners = new Set<(state: RoundState) => void>();
  private walletListeners = new Set<(balance: number) => void>();
  private noticeListeners = new Set<(notice: ServiceNotice) => void>();
  private registrationTimer: Timer = null;
  private callTimer: Timer = null;
  private botTimer: Timer = null;
  private finishTimer: Timer = null;
  private registrationMs: number;
  private callMinMs: number;
  private callMaxMs: number;
  private finishedMs: number;
  private botFinishedMs: number;
  private rng: () => number;
  private now: () => number;
  private disposed = false;
  private nextStake: Stake = 10;
  private cardCache = new Map<number, BingoCard>();

  constructor(options: MockGameOptions = {}) {
    this.registrationMs = options.registrationMs ?? DEFAULTS.registrationMs;
    this.callMinMs = options.callMinMs ?? DEFAULTS.callMinMs;
    this.callMaxMs = Math.max(this.callMinMs, options.callMaxMs ?? DEFAULTS.callMaxMs);
    this.finishedMs = options.finishedMs ?? DEFAULTS.finishedMs;
    this.botFinishedMs = options.botFinishedMs ?? DEFAULTS.botFinishedMs;
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? (() => Date.now());

    this.state = this.blankState(1);
    this.startRegistration(1);
  }

  // ------------------------------------------------------------- public API

  getState(): RoundState {
    return this.state;
  }

  subscribe(listener: (state: RoundState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeWallet(listener: (balance: number) => void): () => void {
    this.walletListeners.add(listener);
    return () => {
      this.walletListeners.delete(listener);
    };
  }

  subscribeNotices(listener: (notice: ServiceNotice) => void): () => void {
    this.noticeListeners.add(listener);
    return () => {
      this.noticeListeners.delete(listener);
    };
  }

  setStake(stake: Stake): void {
    if (stake !== 10 && stake !== 20) return;
    this.nextStake = stake;
    if (this.state.stake !== stake) {
      this.state = { ...this.state, stake };
      this.emit();
    }
  }

  selectCartela(cartela: number | null): void {
    if (this.state.phase !== "registration") return;
    if (cartela !== null) {
      if (!Number.isInteger(cartela) || cartela < 1 || cartela > CARTELA_COUNT) return;
      if (this.state.botCartelas[cartela]) return;
    }
    if (this.state.playerCartela === cartela) return;
    this.state = { ...this.state, playerCartela: cartela };
    this.emit();
  }

  refreshTaken(): void {
    if (this.disposed) return;
    if (this.state.phase !== "registration") {
      this.emit();
      return;
    }
    const botCartelas: Record<number, string> = { ...this.state.botCartelas };
    const free: number[] = [];
    for (let n = 1; n <= CARTELA_COUNT; n += 1) {
      if (!botCartelas[n] && n !== this.state.playerCartela) free.push(n);
    }
    const add = Math.min(free.length, 2 + Math.floor(this.rng() * 4));
    for (let i = 0; i < add; i += 1) {
      const index = Math.floor(this.rng() * free.length);
      const [cartela] = free.splice(index, 1);
      if (cartela === undefined) break;
      const name = BOT_NAMES[Object.keys(botCartelas).length % BOT_NAMES.length];
      botCartelas[cartela] = name;
    }
    this.state = { ...this.state, botCartelas };
    this.emit();
  }

  async claimBingo(pattern: string): Promise<ClaimResult> {
    if (this.state.phase !== "live") {
      return { ok: false, reason: "This round is not live." };
    }
    const cartela = this.state.playerCartela;
    if (cartela === null) {
      return { ok: false, reason: "You are watching this round." };
    }
    const card = this.cardFor(cartela);
    const patterns = findWinningPatterns(marksFromCalled(card, this.state.called));
    if (patterns.length === 0) {
      return { ok: false, reason: "No winning pattern on your card yet." };
    }
    const matched = patterns.find((p) => p.label === pattern) ?? patterns[0];
    const prize = this.state.derash;
    this.finishRound({
      kind: "you",
      name: "You",
      cartela,
      pattern: matched.label,
      prize,
    });
    return { ok: true, prize, pattern: matched.label };
  }

  leaveRound(): void {
    if (this.state.phase === "live" || this.state.phase === "finished") {
      if (this.state.playerCartela !== null) {
        this.state = { ...this.state, playerCartela: null };
        this.emit();
      }
    }
  }

  sync(): void {
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
    this.listeners.clear();
    this.walletListeners.clear();
    this.noticeListeners.clear();
  }

  // ------------------------------------------------------------- internals

  private blankState(roundNo: number): RoundState {
    return {
      roundNo,
      gameId: this.makeGameId(),
      phase: "registration",
      stake: this.nextStake,
      registrationEndsAt: this.now(),
      liveStartedAt: null,
      finishedAt: null,
      called: [],
      botCartelas: {},
      players: [],
      playerCartela: null,
      derash: 0,
      winner: null,
    };
  }

  private emit(): void {
    if (this.disposed) return;
    for (const listener of [...this.listeners]) listener(this.state);
  }

  private clearTimers(): void {
    if (this.registrationTimer) clearTimeout(this.registrationTimer);
    if (this.callTimer) clearTimeout(this.callTimer);
    if (this.botTimer) clearTimeout(this.botTimer);
    if (this.finishTimer) clearTimeout(this.finishTimer);
    this.registrationTimer = null;
    this.callTimer = null;
    this.botTimer = null;
    this.finishTimer = null;
  }

  private makeGameId(): string {
    let suffix = "";
    for (let i = 0; i < 6; i += 1) {
      suffix += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
    }
    return `BB${suffix}`;
  }

  private cardFor(cartela: number): BingoCard {
    let card = this.cardCache.get(cartela);
    if (!card) {
      card = generateCartela(cartela);
      this.cardCache.set(cartela, card);
    }
    return card;
  }

  private shuffled<T>(items: readonly T[]): T[] {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  private pickBotCartelas(): Record<number, string> {
    const count = 12 + Math.floor(this.rng() * 13); // 12..24 other players
    const cartelas = this.shuffled(Array.from({ length: CARTELA_COUNT }, (_, i) => i + 1));
    const taken: Record<number, string> = {};
    for (let i = 0; i < count && i < cartelas.length; i += 1) {
      taken[cartelas[i]] = BOT_NAMES[i % BOT_NAMES.length];
    }
    return taken;
  }

  private startRegistration(roundNo: number): void {
    if (this.disposed) return;
    this.clearTimers();
    const now = this.now();
    this.state = {
      roundNo,
      gameId: this.makeGameId(),
      phase: "registration",
      stake: this.nextStake,
      registrationEndsAt: now + this.registrationMs,
      liveStartedAt: null,
      finishedAt: null,
      called: [],
      botCartelas: this.pickBotCartelas(),
      players: [],
      playerCartela: null,
      derash: 0,
      winner: null,
    };
    this.registrationTimer = setTimeout(() => {
      this.registrationTimer = null;
      this.startLive();
    }, this.registrationMs);
    this.emit();
  }

  private startLive(): void {
    if (this.disposed) return;
    this.clearTimers();
    const now = this.now();
    const players: MockPlayer[] = Object.entries(this.state.botCartelas).map(([cartela, name], i) => ({
      id: `bot-${i}`,
      name,
      cartela: Number(cartela),
      isYou: false,
    }));
    if (this.state.playerCartela !== null) {
      players.push({
        id: "you",
        name: "You",
        cartela: this.state.playerCartela,
        isYou: true,
      });
    }
    this.state = {
      ...this.state,
      phase: "live",
      liveStartedAt: now,
      called: [],
      players,
      derash: this.state.stake * players.length,
      winner: null,
    };
    this.emit();
    this.scheduleNextCall();
  }

  private scheduleNextCall(): void {
    const delay = this.callMinMs + this.rng() * (this.callMaxMs - this.callMinMs);
    this.callTimer = setTimeout(() => {
      this.callTimer = null;
      this.callNext();
    }, delay);
  }

  private callNext(): void {
    if (this.disposed || this.state.phase !== "live") return;

    const calledSet = new Set(this.state.called);
    const remaining: number[] = [];
    for (let n = 1; n <= 75; n += 1) {
      if (!calledSet.has(n)) remaining.push(n);
    }

    if (remaining.length === 0) {
      this.finishRound(null);
      return;
    }

    const pick = remaining[Math.floor(this.rng() * remaining.length)];
    const called = [...this.state.called, pick];
    calledSet.add(pick);
    this.state = { ...this.state, called };
    this.emit();

    if (!this.botTimer) {
      const botWinner = this.findBotWithFullHouse(calledSet);
      if (botWinner) {
        this.botTimer = setTimeout(() => {
          this.botTimer = null;
          this.botClaims(botWinner);
        }, this.botFinishedMs);
      }
    }

    this.scheduleNextCall();
  }

  private findBotWithFullHouse(called: ReadonlySet<number>): MockPlayer | null {
    for (const player of this.state.players) {
      if (player.isYou) continue;
      const marks = marksFromCalled(this.cardFor(player.cartela), called);
      if (isFullHouse(marks)) return player;
    }
    return null;
  }

  private botClaims(bot: MockPlayer): void {
    if (this.state.phase !== "live") return;
    this.finishRound({
      kind: "other",
      name: bot.name,
      cartela: bot.cartela,
      pattern: "Full House",
      prize: this.state.derash,
    });
  }

  private finishRound(winner: RoundWinner | null): void {
    this.clearTimers();
    this.state = {
      ...this.state,
      phase: "finished",
      finishedAt: this.now(),
      winner,
    };
    this.emit();
    this.finishTimer = setTimeout(() => {
      this.finishTimer = null;
      if (this.disposed) return;
      this.startRegistration(this.state.roundNo + 1);
    }, this.finishedMs);
  }
}

/**
 * App default: a normal-paced mock game loop, or a fast loop when the URL has
 * `?fast=1` (handy for testing the full registration -> live -> result flow).
 */
export function createDefaultGameService(): GameService {
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  if (params?.get("fast") === "1") {
    return new MockGameService({
      registrationMs: 9_000,
      callMinMs: 900,
      callMaxMs: 1_300,
      finishedMs: 4_000,
      botFinishedMs: 700,
    });
  }
  return new MockGameService();
}
