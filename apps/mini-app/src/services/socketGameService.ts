import { io } from "socket.io-client";
import type {
  BingoActionResult,
  BingoClaimResult,
  BingoNotice,
  BingoRoundState,
  BingoStateEvent,
  BingoWalletEvent,
  WalletBalances,
} from "@bingo/shared";
import { API_URL } from "../lib/api";
import type {
  ClaimResult,
  GameService,
  RoundState,
  RoundWinner,
  ServiceNotice,
  Stake,
} from "./gameService";

/** Minimal Socket.IO surface used by the service (keeps unit tests transport-free). */
export interface BingoSocketLike {
  connected: boolean;
  connect(): void;
  disconnect(): void;
  on(event: string, handler: (...args: never[]) => void): unknown;
  off?(event: string, handler?: (...args: never[]) => void): unknown;
  emit(event: string, ...args: unknown[]): unknown;
}

export interface SocketGameServiceOptions {
  token: string;
  /** API origin (defaults to VITE_API_URL / localhost:4000). */
  url?: string;
  initialStake?: Stake;
  /** Injectable socket factory for tests. */
  socketFactory?: (url: string, token: string) => BingoSocketLike;
  now?: () => number;
}

const BLANK_GAME_ID = "BB------";
const CLAIM_TIMEOUT_MS = 10_000;

export function blankRoundState(stake: Stake, now: number): RoundState {
  return {
    roundNo: 0,
    gameId: BLANK_GAME_ID,
    phase: "registration",
    stake,
    registrationEndsAt: now,
    liveStartedAt: null,
    finishedAt: null,
    nextRoundAt: null,
    called: [],
    botCartelas: {},
    players: [],
    playerCartelas: [],
    derash: 0,
    winner: null,
    winners: [],
  };
}

/**
 * Adapts a server-authoritative `BingoRoundState` (wire protocol) into the
 * UI-facing `RoundState`, shifting server timestamps onto the local clock.
 */
export function mapServerRound(src: BingoRoundState, clockSkewMs: number): RoundState {
  const botCartelas: Record<number, string> = {};
  for (const [key, name] of Object.entries(src.takenCartelas ?? {})) {
    const cartela = Number(key);
    if (Number.isFinite(cartela)) botCartelas[cartela] = name;
  }
  const mapWinner = (srcWinner: NonNullable<BingoRoundState["winner"]>): RoundWinner => ({
    kind: srcWinner.kind === "you" ? "you" : "other",
    name: srcWinner.name,
    cartela: srcWinner.cartela,
    pattern: srcWinner.pattern,
    prize: srcWinner.prize,
  });
  const winners = Array.isArray(src.winners)
    ? src.winners.map(mapWinner)
    : src.winner
      ? [mapWinner(src.winner)]
      : [];
  const winner: RoundWinner | null = winners[0] ?? null;
  return {
    roundNo: src.roundNo,
    gameId: src.gameId,
    phase: src.phase,
    stake: src.stake,
    registrationEndsAt: src.registrationEndsAt + clockSkewMs,
    liveStartedAt: src.liveStartedAt === null ? null : src.liveStartedAt + clockSkewMs,
    finishedAt: src.finishedAt === null ? null : src.finishedAt + clockSkewMs,
    nextRoundAt: src.nextRoundAt === null ? null : src.nextRoundAt + clockSkewMs,
    called: [...src.called],
    botCartelas,
    players: src.players.map((p) => ({ ...p })),
    playerCartelas: [...src.playerCartelas],
    derash: src.derash,
    winner,
    winners,
  };
}

function defaultSocketFactory(url: string, token: string): BingoSocketLike {
  const socket = io(`${url.replace(/\/+$/, "")}/bingo`, {
    auth: { token },
    transports: ["websocket"],
    autoConnect: false,
    reconnection: true,
    reconnectionDelay: 800,
    reconnectionDelayMax: 4_000,
  });
  return socket as unknown as BingoSocketLike;
}

interface PendingClaim {
  resolve: (result: ClaimResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Real-time JAH BINGO transport backed by the API's Socket.IO `/bingo`
 * namespace. Implements the same `GameService` boundary as `MockGameService`
 * so the store and screens stay transport-agnostic.
 *
 * Reconnecting re-subscribes to the active stake table; the server replies
 * with a personalized snapshot, which is how reload/resume restores the
 * current round, the player's cartelas, called balls and marks.
 */
export class SocketGameService implements GameService {
  private readonly socket: BingoSocketLike;
  private readonly now: () => number;
  private readonly stateListeners = new Set<(state: RoundState) => void>();
  private readonly walletListeners = new Set<(wallet: WalletBalances) => void>();
  private readonly noticeListeners = new Set<(notice: ServiceNotice) => void>();
  private readonly cache = new Map<Stake, RoundState>();
  private readonly pendingClaims = new Map<number, PendingClaim>();
  private stake: Stake;
  private state: RoundState;
  private clockSkewMs = 0;
  private claimSeq = 0;
  private disposed = false;
  private connectionNotified = false;

  constructor(options: SocketGameServiceOptions) {
    this.now = options.now ?? (() => Date.now());
    this.stake = options.initialStake ?? 10;
    this.state = blankRoundState(this.stake, this.now());
    const factory = options.socketFactory ?? defaultSocketFactory;
    this.socket = factory(options.url ?? API_URL, options.token);

    this.socket.on("connect", this.handleConnect);
    this.socket.on("disconnect", this.handleDisconnect);
    this.socket.on("connect_error", this.handleConnectError);
    this.socket.on("bingo:state", this.handleState);
    this.socket.on("bingo:wallet", this.handleWallet);
    this.socket.on("bingo:notice", this.handleNotice);
    this.socket.connect();
  }

  // ------------------------------------------------------------- public API

  getState(): RoundState {
    return this.state;
  }

  subscribe(listener: (state: RoundState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  subscribeWallet(listener: (wallet: WalletBalances) => void): () => void {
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
    if (stake !== 10) return;
    if (stake === this.stake) return;
    this.stake = stake;
    this.state = this.cache.get(stake) ?? blankRoundState(stake, this.now());
    this.emitState();
    this.watch();
  }

  selectCartela(cartela: number | null): void {
    if (this.disposed) return;
    this.emitAction(
      "bingo:selectCartela",
      { cartela: cartela === null ? null : Math.trunc(cartela) },
    );
  }

  refreshTaken(): void {
    this.sync();
  }

  sync(): void {
    if (this.disposed) return;
    this.emitAction("bingo:refresh", {});
  }

  claimBingo(pattern: string, cartela?: number): Promise<ClaimResult> {
    if (this.disposed) return Promise.resolve({ ok: false, reason: "The game connection is closed." });
    if (!this.socket.connected) {
      return Promise.resolve({ ok: false, reason: "You are offline. Reconnecting…" });
    }
    return new Promise<ClaimResult>((resolve) => {
      const id = ++this.claimSeq;
      const timer = setTimeout(() => {
        if (this.pendingClaims.delete(id)) {
          resolve({ ok: false, reason: "The server did not respond. Please try again." });
        }
      }, CLAIM_TIMEOUT_MS);
      this.pendingClaims.set(id, { resolve, timer });
      const payload = cartela === undefined ? { pattern } : { pattern, cartela };
      this.socket.emit("bingo:claim", payload, (result: BingoClaimResult) => {
        const pending = this.pendingClaims.get(id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingClaims.delete(id);
        if (result?.ok) {
          pending.resolve({ ok: true, prize: result.prize, pattern: result.pattern });
        } else {
          pending.resolve({ ok: false, reason: result?.reason ?? "Could not claim Bingo." });
        }
      });
    });
  }

  leaveRound(): void {
    if (this.disposed) return;
    this.emitAction("bingo:leave", {});
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.failPendingClaims("The game connection was closed.");
    this.socket.off?.("connect", this.handleConnect as (...args: never[]) => void);
    this.socket.off?.("disconnect", this.handleDisconnect as (...args: never[]) => void);
    this.socket.off?.("connect_error", this.handleConnectError as (...args: never[]) => void);
    this.socket.off?.("bingo:state", this.handleState as (...args: never[]) => void);
    this.socket.off?.("bingo:wallet", this.handleWallet as (...args: never[]) => void);
    this.socket.off?.("bingo:notice", this.handleNotice as (...args: never[]) => void);
    this.socket.disconnect();
    this.stateListeners.clear();
    this.walletListeners.clear();
    this.noticeListeners.clear();
    this.cache.clear();
  }

  // ---------------------------------------------------------- socket events

  private readonly handleConnect = (): void => {
    if (this.disposed) return;
    this.connectionNotified = false;
    this.watch();
  };

  private readonly handleDisconnect = (reason?: unknown): void => {
    if (this.disposed) return;
    this.failPendingClaims("Connection lost. Reconnecting…");
    if (reason !== "io client disconnect") {
      this.notifyOnce({
        code: "CONNECTION",
        message: "Connection lost. Reconnecting…",
      });
    }
  };

  private readonly handleConnectError = (): void => {
    if (this.disposed) return;
    this.notifyOnce({
      code: "CONNECTION",
      message: "Cannot reach the game server. Reconnecting…",
    });
  };

  private readonly handleState = (event: BingoStateEvent | undefined): void => {
    if (this.disposed || !event || !event.state) return;
    if (typeof event.serverNow === "number" && Number.isFinite(event.serverNow)) {
      this.clockSkewMs = this.now() - event.serverNow;
    }
    const mapped = mapServerRound(event.state, this.clockSkewMs);
    if (mapped.roundNo <= 0) return;
    this.cache.set(mapped.stake, mapped);
    if (mapped.stake !== this.stake) return;
    this.state = mapped;
    this.emitState();
  };

  private readonly handleWallet = (event: BingoWalletEvent | number | undefined): void => {
    if (this.disposed) return;
    const wallet =
      typeof event === "number"
        ? { balance: event, playBalance: 0, mainBalance: event }
        : event && typeof event === "object"
          ? {
              balance: event.balance,
              playBalance: event.playBalance ?? 0,
              mainBalance:
                typeof event.mainBalance === "number"
                  ? event.mainBalance
                  : Math.max(0, (event.balance ?? 0) - (event.playBalance ?? 0)),
            }
          : null;
    if (
      !wallet ||
      !Number.isFinite(wallet.balance) ||
      wallet.balance < 0 ||
      !Number.isFinite(wallet.playBalance) ||
      wallet.playBalance < 0 ||
      !Number.isFinite(wallet.mainBalance) ||
      wallet.mainBalance < 0
    ) {
      return;
    }
    for (const listener of [...this.walletListeners]) listener(wallet);
  };

  private readonly handleNotice = (notice: BingoNotice | undefined): void => {
    if (this.disposed || !notice?.code) return;
    this.notify({ code: notice.code, message: notice.message || "Something went wrong." });
  };

  // -------------------------------------------------------------- internals

  private watch(): void {
    if (this.disposed || !this.socket.connected) return;
    this.socket.emit(
      "bingo:watch",
      { stake: this.stake },
      (result: BingoActionResult | undefined) => {
        if (result && !result.ok) {
          this.notify({ code: result.code ?? "WATCH_FAILED", message: result.reason ?? "Could not open this table." });
        }
      },
    );
  }

  private emitAction(event: string, payload: unknown): void {
    if (!this.socket.connected) {
      this.notify({ code: "OFFLINE", message: "You are offline. Reconnecting…" });
      return;
    }
    this.socket.emit(event, payload, (result: BingoActionResult | undefined) => {
      if (result && !result.ok) {
        this.notify({
          code: result.code ?? "ACTION_FAILED",
          message: result.reason ?? "Action failed. Please try again.",
        });
      }
    });
  }

  private notify(notice: ServiceNotice): void {
    for (const listener of [...this.noticeListeners]) listener(notice);
  }

  private notifyOnce(notice: ServiceNotice): void {
    if (this.connectionNotified) return;
    this.connectionNotified = true;
    this.notify(notice);
  }

  private emitState(): void {
    for (const listener of [...this.stateListeners]) listener(this.state);
  }

  private failPendingClaims(reason: string): void {
    for (const [id, pending] of this.pendingClaims) {
      clearTimeout(pending.timer);
      this.pendingClaims.delete(id);
      pending.resolve({ ok: false, reason });
    }
  }
}
