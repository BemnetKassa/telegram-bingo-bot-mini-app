import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { BingoHistoryEntry, LedgerEntryView, PublicConfig, WalletBalances } from "@bingo/shared";
import { createDefaultGameService, type GameService, type RoundState, type Stake } from "../services/gameService";
import { ApiError, type AccountApi, type PaymentRequestView } from "../lib/api";
import { announceBall, announceBingo, primeAudio, stopAnnouncements } from "../utils/announcer";
import {
  applyCalledNumbers,
  createEmptyMarks,
  findWinningPatterns,
  generateCartela,
  marksFromCalled,
  MAX_CARTELAS_PER_PLAYER,
  type BingoCard,
  type Marks,
} from "../utils/bingo";
import { formatNumber } from "../utils/format";
import { getWebApp, haptic } from "../lib/telegram";

export type TabKey = "game" | "history" | "wallet" | "profile" | "admin";
export type GameView = "lobby" | "cartela" | "live";
export type ToastTone = "info" | "success" | "error";

export interface ProfileInfo {
  id: string;
  telegramId: number;
  firstName: string;
  lastName?: string | null;
  username?: string | null;
  photoUrl?: string | null;
  phone?: string | null;
  demo?: boolean;
  /** True when the backend reports the admin role for this player. */
  isAdmin?: boolean;
}

export interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
}

export interface GameStoreState {
  profile: ProfileInfo;
  tab: TabKey;
  view: GameView;
  round: RoundState;
  /** Authoritative total wallet balance from the backend (playBalance + mainBalance). */
  balance: number;
  /** Play Wallet: deposits, welcome bonus and referral bonuses. Used first for entries. */
  playBalance: number;
  /** Main Wallet: winnings + pre-split balances. Withdrawable when requirements are met. */
  mainBalance: number;
  stake: Stake;
  /** Cartelas selected (or reserved) in the current registration window, up to 3. */
  selectedCartelas: number[];
  /** Cartela currently shown on the live screen (one of round.playerCartelas). */
  activeCartela: number | null;
  /** The active cartela's 5x5 grid (null when watching). */
  card: BingoCard | null;
  /** Marks for the active cartela. */
  marked: Marks;
  automatic: boolean;
  muted: boolean;
  /** Server-side round history for this player. */
  history: BingoHistoryEntry[];
  historyLoading: boolean;
  /** Backend wallet ledger (deposits, bonuses, stakes, winnings...). */
  ledger: LedgerEntryView[];
  /** Recent deposit / withdrawal requests handled by the bot + admins. */
  payments: PaymentRequestView[];
  walletLoading: boolean;
  config: PublicConfig | null;
  rulesOpen: boolean;
  toast: Toast | null;
  refreshing: boolean;
  /** True when the player closed the winner modal for the current finished round. */
  winnerDismissed: boolean;
}

const KEY_SETTINGS = "bingo433:settings:v1";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable in private webviews - state still works in memory.
  }
}

function readSettings(): { automatic: boolean; muted: boolean } {
  const raw = readJson<{ automatic?: boolean; muted?: boolean }>(KEY_SETTINGS, {});
  return {
    automatic: typeof raw.automatic === "boolean" ? raw.automatic : true,
    muted: typeof raw.muted === "boolean" ? raw.muted : false,
  };
}

function sameCartelas(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export interface GameStoreOptions {
  profile: ProfileInfo;
  /** Starting total balance from the login response (kept live by wallet pushes/API). */
  balance: number;
  /** Starting Play Wallet balance; defaults to 0 for older callers that only pass `balance`. */
  playBalance?: number;
  /** Starting Main Wallet balance; defaults to the rest of `balance`. */
  mainBalance?: number;
  service?: GameService;
  account?: AccountApi | null;
}

function normalizeWallet(wallet: Partial<WalletBalances> & { balance: number }): WalletBalances {
  const total = Math.max(0, Math.round(Number.isFinite(wallet.balance) ? wallet.balance : 0));
  const rawPlay = wallet.playBalance;
  const rawMain = wallet.mainBalance;
  let playBalance =
    typeof rawPlay === "number" && Number.isFinite(rawPlay) ? Math.max(0, Math.round(rawPlay)) : 0;
  let mainBalance =
    typeof rawMain === "number" && Number.isFinite(rawMain)
      ? Math.max(0, Math.round(rawMain))
      : Math.max(0, total - playBalance);
  // Never let the two buckets exceed the backend's authoritative total.
  playBalance = Math.min(playBalance, total);
  mainBalance = Math.min(mainBalance, Math.max(0, total - playBalance));
  return { balance: playBalance + mainBalance, playBalance, mainBalance };
}

export class GameStore {
  private state: GameStoreState;
  private listeners = new Set<() => void>();
  private service: GameService;
  private account: AccountApi | null;
  private unsubscribeState: () => void;
  private unsubscribeWallet: () => void;
  private unsubscribeNotices: () => void;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  private walletReqSeq = 0;
  private historyReqSeq = 0;
  private claiming = false;
  /** Winning state already auto-claimed, keyed by round/cartela/pattern. */
  private autoClaimKey: string | null = null;
  private disposed = false;
  /** Generated grids for every cartela the player holds in the current round. */
  private cardsByCartela = new Map<number, BingoCard>();
  /** Per-cartela marks so manual daubs on one cartela survive switching to the other. */
  private marksByCartela = new Map<number, Marks>();

  constructor(opts: GameStoreOptions) {
    this.service = opts.service ?? createDefaultGameService();
    this.account = opts.account ?? null;
    const round = this.service.getState();
    const settings = readSettings();

    // Resume immediately if the service already knows the current round
    // (a live/finished round opens the live screen, a reservation opens the
    // cartela picker); otherwise wait for the first server snapshot.
    let view: GameView = "lobby";
    let selectedCartelas: number[] = [];
    let activeCartela: number | null = null;
    let card: BingoCard | null = null;
    let marked: Marks = createEmptyMarks();
    if (round.roundNo > 0) {
      if (round.phase === "registration") {
        selectedCartelas = [...round.playerCartelas];
        if (selectedCartelas.length > 0) view = "cartela";
      } else {
        view = "live";
        const hydrated = this.hydrateLiveCards(round, false, null, settings.automatic);
        activeCartela = hydrated.activeCartela;
        card = hydrated.card;
        marked = hydrated.marked;
      }
    }

    const startingWallet = normalizeWallet({
      balance: opts.balance,
      playBalance: opts.playBalance,
      mainBalance: opts.mainBalance,
    });
    this.state = {
      profile: opts.profile,
      tab: "game",
      view,
      round,
      balance: startingWallet.balance,
      playBalance: startingWallet.playBalance,
      mainBalance: startingWallet.mainBalance,
      stake: round.stake,
      selectedCartelas,
      activeCartela,
      card,
      marked,
      automatic: settings.automatic,
      muted: settings.muted,
      history: [],
      historyLoading: Boolean(this.account),
      ledger: [],
      payments: [],
      walletLoading: Boolean(this.account),
      config: null,
      rulesOpen: false,
      toast: null,
      refreshing: false,
      winnerDismissed: false,
    };

    this.unsubscribeState = this.service.subscribe((next) => this.onRound(next));
    this.unsubscribeWallet = this.service.subscribeWallet((wallet) => {
      if (this.disposed || !Number.isFinite(wallet.balance) || wallet.balance < 0) return;
      this.set(normalizeWallet(wallet));
    });
    this.unsubscribeNotices = this.service.subscribeNotices((notice) => {
      if (this.disposed) return;
      this.showToast(notice.message, notice.code === "INSUFFICIENT_FUNDS" ? "error" : "info");
    });

    if (this.account) {
      void this.refreshWallet();
      void this.loadHistory();
    }

    if (this.state.round.phase === "live") this.maybeAutoClaim();
  }

  // -------------------------------------------------- external store plumbing

  getState = (): GameStoreState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<GameStoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  private persistSettings(): void {
    writeJson(KEY_SETTINGS, {
      automatic: this.state.automatic,
      muted: this.state.muted,
    });
  }

  // ------------------------------------------------------------ cartela cards

  private clearLiveCards(): void {
    this.cardsByCartela.clear();
    this.marksByCartela.clear();
    this.autoClaimKey = null;
  }

  private cardFor(cartela: number): BingoCard {
    let card = this.cardsByCartela.get(cartela);
    if (!card) {
      card = generateCartela(cartela);
      this.cardsByCartela.set(cartela, card);
    }
    return card;
  }

  private marksFor(cartela: number): Marks {
    let marks = this.marksByCartela.get(cartela);
    if (!marks) {
      marks = createEmptyMarks();
      this.marksByCartela.set(cartela, marks);
    }
    return marks;
  }

  /**
   * Build (or rebuild) grids and marks for every cartela the player holds in a
   * live/finished round. `freshStart` means the round just began from
   * registration: with Automatic off the player starts with an unmarked card.
   */
  private hydrateLiveCards(
    round: RoundState,
    freshStart: boolean,
    prefer: number | null,
    automatic: boolean,
  ): { activeCartela: number | null; card: BingoCard | null; marked: Marks } {
    this.clearLiveCards();
    const owned = round.playerCartelas;
    for (const cartela of owned) {
      const card = generateCartela(cartela);
      this.cardsByCartela.set(cartela, card);
      const marked = automatic || !freshStart ? marksFromCalled(card, round.called) : createEmptyMarks();
      this.marksByCartela.set(cartela, marked);
    }
    const activeCartela =
      prefer !== null && owned.includes(prefer) ? prefer : (owned[0] ?? null);
    return {
      activeCartela,
      card: activeCartela !== null ? this.cardFor(activeCartela) : null,
      marked: activeCartela !== null ? this.marksFor(activeCartela) : createEmptyMarks(),
    };
  }

  // ------------------------------------------------------ service event sync

  private onRound(next: RoundState): void {
    if (this.disposed) return;
    if (next.roundNo <= 0) {
      // Blank placeholder while a stake table snapshot is still in flight.
      if (next.stake !== this.state.round.stake) {
        this.clearLiveCards();
        this.set({
          round: next,
          stake: next.stake,
          selectedCartelas: [],
          activeCartela: null,
          card: null,
          marked: createEmptyMarks(),
        });
      } else {
        this.set({ round: next });
      }
      return;
    }

    const prev = this.state.round;
    const firstSnapshot = prev.roundNo <= 0;
    const sameTable =
      !firstSnapshot &&
      prev.stake === next.stake &&
      prev.roundNo === next.roundNo &&
      prev.gameId === next.gameId &&
      prev.phase === next.phase;
    if (sameTable) {
      this.syncSameRound(prev, next);
      return;
    }
    this.transitionRound(prev, next, firstSnapshot);
  }

  /** New calls, cartela reservations or a leave event inside the same round. */
  private syncSameRound(prev: RoundState, next: RoundState): void {
    if (next.phase === "registration") {
      // Keep the optimistic selection in sync with the authoritative snapshot
      // (reverts a rejected/lost cartela race).
      this.set({ round: next, selectedCartelas: [...next.playerCartelas] });
      return;
    }

    if (next.phase === "live") {
      const owned = next.playerCartelas;
      const sameOwned = sameCartelas(prev.playerCartelas, owned);

      if (!sameOwned) {
        // The player left the round or ownership changed: drop stale grids.
        for (const cartela of [...this.cardsByCartela.keys()]) {
          if (!owned.includes(cartela)) {
            this.cardsByCartela.delete(cartela);
            this.marksByCartela.delete(cartela);
          }
        }
        for (const cartela of owned) {
          if (this.cardsByCartela.has(cartela)) continue;
          const card = generateCartela(cartela);
          this.cardsByCartela.set(cartela, card);
          this.marksByCartela.set(cartela, marksFromCalled(card, next.called));
        }
      } else {
        for (const cartela of owned) {
          if (!this.cardsByCartela.has(cartela)) {
            const card = generateCartela(cartela);
            this.cardsByCartela.set(cartela, card);
            this.marksByCartela.set(cartela, marksFromCalled(card, next.called));
          }
        }
      }

      const grew = next.called.length > prev.called.length;
      const newCalls = grew ? next.called.slice(prev.called.length) : [];
      if (grew && this.state.automatic) {
        for (const cartela of owned) {
          const card = this.cardFor(cartela);
          const updated = applyCalledNumbers(this.marksFor(cartela), card, newCalls);
          this.marksByCartela.set(cartela, updated);
        }
      }
      // Announce every new call for all watchers — players with cartelas and
      // spectators who are only watching the round.
      if (grew && newCalls.length > 0) {
        const latest = newCalls[newCalls.length - 1];
        if (latest !== undefined) {
          announceBall(latest, this.state.muted);
        }
      }

      const activeCartela =
        this.state.activeCartela !== null && owned.includes(this.state.activeCartela)
          ? this.state.activeCartela
          : (owned[0] ?? null);
      this.set({
        round: next,
        activeCartela,
        card: activeCartela !== null ? this.cardFor(activeCartela) : null,
        marked: activeCartela !== null ? this.marksFor(activeCartela) : createEmptyMarks(),
      });
      this.maybeAutoClaim();
      return;
    }

    // Finished snapshot re-broadcast (winner / entry finalization).
    this.set({ round: next });
  }

  /** Round transitions, reload resume and stake-table switches. */
  private transitionRound(prev: RoundState, next: RoundState, firstSnapshot: boolean): void {
    const tableSwitch = !firstSnapshot && prev.stake !== next.stake;
    const naturalNext = !firstSnapshot && !tableSwitch && next.phase === "registration" && prev.phase === "finished";
    const currentView = this.state.view;

    if (next.phase === "registration") {
      let view: GameView = currentView;
      if (naturalNext) {
        // After a result pause the next registration window opens; take the
        // player back to cartela selection (or keep them on the lobby).
        view = currentView === "live" || currentView === "cartela" ? "cartela" : currentView;
      } else if (next.playerCartelas.length > 0) {
        view = "cartela";
      } else if (firstSnapshot || tableSwitch) {
        // Reload with no reservation -> lobby; a Play button press set the
        // view to cartela before switching tables, so preserve that intent.
        view = currentView === "cartela" ? "cartela" : "lobby";
      }
      this.clearLiveCards();
      this.set({
        round: next,
        stake: next.stake,
        view,
        selectedCartelas: [...next.playerCartelas],
        activeCartela: null,
        card: null,
        marked: createEmptyMarks(),
        winnerDismissed: false,
      });
      return;
    }

    // Live or finished round.
    const freshStart = !firstSnapshot && !tableSwitch && prev.phase === "registration";
    const hydrated = this.hydrateLiveCards(next, freshStart, this.state.activeCartela, this.state.automatic);

    let view: GameView = currentView;
    if (firstSnapshot || tableSwitch) view = "live";
    else if (currentView === "cartela" || currentView === "live") view = "live";

    this.set({
      round: next,
      stake: next.stake,
      view,
      selectedCartelas: [],
      activeCartela: hydrated.activeCartela,
      card: hydrated.card,
      marked: hydrated.marked,
      winnerDismissed: false,
    });

    if (next.phase === "live") this.maybeAutoClaim();

    if (next.phase === "finished" && prev.phase === "live") {
      const winners = next.winners?.length ? next.winners : next.winner ? [next.winner] : [];
      if (view === "live" && winners.length > 0) {
        const youWon = winners.some((winner) => winner.kind === "you");
        announceBingo(this.state.muted, youWon);
      }
      void this.refreshWallet({ silent: true });
      void this.loadHistory();
    }
  }

  // ---------------------------------------------------------------- feedback

  showToast(text: string, tone: ToastTone = "info"): void {
    this.toastSeq += 1;
    const toast: Toast = { id: this.toastSeq, text, tone };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.set({ toast });
    this.toastTimer = setTimeout(() => {
      if (this.state.toast?.id === toast.id) this.set({ toast: null });
    }, 2_800);
  }

  dismissToast = (): void => {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.set({ toast: null });
  };

  private errorMessage(err: unknown, fallback: string): string {
    if (err instanceof ApiError) return err.message || fallback;
    if (err instanceof Error && err.message) return err.message;
    return fallback;
  }

  // ----------------------------------------------------------------- navigation

  setTab = (tab: TabKey): void => {
    haptic("select");
    this.set({ tab });
    if (tab === "wallet") void this.refreshWallet({ silent: true });
    if (tab === "history") void this.loadHistory();
  };

  openRules = (): void => {
    haptic("light");
    this.set({ rulesOpen: true });
  };

  closeRules = (): void => {
    this.set({ rulesOpen: false });
  };

  dismissWinner = (): void => {
    haptic("light");
    this.set({ winnerDismissed: true });
  };

  /** Lobby -> 10 ETB table chosen. Opens cartela selection, or live view if a round is on. */
  play = (stake: Stake): void => {
    haptic("medium");
    primeAudio();
    if (this.state.balance < stake) {
      haptic("error");
      this.showToast("Not enough ETB — deposit in the Wallet tab to top up.", "error");
      this.set({ tab: "wallet" });
      void this.refreshWallet({ silent: true });
      return;
    }

    const activeStake = this.service.getState().stake;
    if (activeStake !== stake) {
      // Set the intent first so the synchronous table-switch snapshot handler
      // opens the correct screen for the new stake.
      this.set({ stake, tab: "game", view: "cartela", selectedCartelas: [] });
      this.service.setStake(stake);
    } else {
      this.set({ stake, tab: "game" });
    }

    const round = this.service.getState();
    if (round.roundNo <= 0) {
      this.set({ view: round.phase === "registration" ? "cartela" : "live" });
      return;
    }
    if (round.phase === "registration") {
      this.set({ view: "cartela", selectedCartelas: [...round.playerCartelas] });
      return;
    }
    if (round.playerCartelas.length > 0 && (this.state.card === null || this.state.activeCartela === null)) {
      const hydrated = this.hydrateLiveCards(round, false, this.state.activeCartela, this.state.automatic);
      this.set({ view: "live", ...hydrated });
    } else {
      this.set({ view: "live" });
    }
    this.maybeAutoClaim();
  };

  backToLobby = (): void => {
    haptic("light");
    this.service.selectCartela(null);
    this.set({ view: "lobby", selectedCartelas: [] });
  };

  // -------------------------------------------------------------- cartela pick

  selectCartela = (cartela: number): void => {
    const round = this.service.getState();
    if (round.phase !== "registration" || round.roundNo <= 0) return;
    if (round.botCartelas[cartela]) {
      haptic("error");
      return;
    }
    const current = this.state.selectedCartelas;
    const alreadySelected = current.includes(cartela);
    if (!alreadySelected && current.length >= MAX_CARTELAS_PER_PLAYER) {
      haptic("error");
      this.showToast(`You can select up to ${MAX_CARTELAS_PER_PLAYER} cartelas per round.`, "info");
      return;
    }
    if (!alreadySelected) {
      const cartelasAfter = current.length + 1;
      const needed = cartelasAfter * round.stake;
      if (this.state.balance < needed) {
        haptic("error");
        this.showToast(
          `Low balance: ${cartelasAfter} cartela${cartelasAfter === 1 ? "" : "s"} ${
            cartelasAfter === 1 ? "costs" : "cost"
          } ${needed} ETB, but your wallet has ${formatNumber(this.state.balance)} ETB. Top up in the Wallet tab to pick it.`,
          "error",
        );
        void this.refreshWallet({ silent: true });
        return;
      }
    }
    haptic("select");
    const next = alreadySelected ? current.filter((c) => c !== cartela) : [...current, cartela];
    // Optimistic highlight; the next authoritative snapshot confirms or reverts it.
    this.set({ selectedCartelas: next });
    this.service.selectCartela(cartela);
  };

  refreshCartelas = (): void => {
    haptic("light");
    this.service.refreshTaken();
  };

  // -------------------------------------------------------------------- live

  /** Switch the visible cartela on the live screen (players may hold two). */
  setActiveCartela = (cartela: number): void => {
    const round = this.service.getState();
    if (round.phase === "registration" || !round.playerCartelas.includes(cartela)) return;
    haptic("select");
    this.set({
      activeCartela: cartela,
      card: this.cardFor(cartela),
      marked: this.marksFor(cartela),
    });
    this.maybeAutoClaim();
  };

  /** Cartelas the player holds that currently have a completed line. */
  getWinningCartelas = (): number[] => {
    const round = this.state.round;
    if (round.phase !== "live") return [];
    return round.playerCartelas.filter(
      (cartela) => findWinningPatterns(this.marksFor(cartela)).length > 0,
    );
  };

  toggleAutomatic = (): void => {
    const automatic = !this.state.automatic;
    haptic("select");
    if (automatic && this.state.round.phase === "live") {
      for (const cartela of this.state.round.playerCartelas) {
        const card = this.cardFor(cartela);
        this.marksByCartela.set(cartela, marksFromCalled(card, this.state.round.called));
      }
    }
    const active = this.state.activeCartela;
    this.set({
      automatic,
      marked:
        active !== null && this.state.round.phase !== "registration"
          ? this.marksFor(active)
          : this.state.marked,
    });
    this.persistSettings();
    if (this.state.round.phase === "live") this.maybeAutoClaim();
  };

  toggleMute = (): void => {
    const muted = !this.state.muted;
    haptic("light");
    if (muted) stopAnnouncements();
    else primeAudio();
    this.set({ muted });
    this.persistSettings();
  };

  /** Manual daub: only called numbers can be marked when Automatic is off. */
  tapCell = (row: number, col: number): void => {
    const { round, card, automatic, activeCartela } = this.state;
    if (
      round.phase !== "live" ||
      !card ||
      activeCartela === null ||
      !round.playerCartelas.includes(activeCartela)
    ) {
      return;
    }
    if (row === 2 && col === 2) return;
    if (automatic) {
      haptic("light");
      this.showToast("Automatic daub is on — turn it off to mark manually.", "info");
      return;
    }
    const value = card[row]?.[col];
    if (value === undefined || !round.called.includes(value)) {
      haptic("error");
      return;
    }
    haptic("select");
    const current = this.marksFor(activeCartela);
    const next = current.map((r) => r.slice());
    next[row][col] = !next[row][col];
    this.marksByCartela.set(activeCartela, next);
    this.set({ marked: next });
    this.maybeAutoClaim();
  };

  /** First owned cartela (active cartela first) that currently has a completed line. */
  private findWinningCartela(): { cartela: number; patterns: ReturnType<typeof findWinningPatterns> } | null {
    const { round, activeCartela } = this.state;
    if (round.phase !== "live" || round.playerCartelas.length === 0) return null;
    const owned = round.playerCartelas;
    const ordered =
      activeCartela !== null && owned.includes(activeCartela)
        ? [activeCartela, ...owned.filter((cartela) => cartela !== activeCartela)]
        : [...owned];
    for (const cartela of ordered) {
      const patterns = findWinningPatterns(this.marksFor(cartela));
      if (patterns.length > 0) return { cartela, patterns };
    }
    return null;
  }

  /** Press BINGO automatically once a completed line appears on any owned cartela. */
  private maybeAutoClaim(): void {
    if (this.disposed || this.claiming) return;
    const candidate = this.findWinningCartela();
    if (!candidate) return;
    const key = `${this.state.round.gameId}:${candidate.cartela}:${candidate.patterns[0].label}`;
    if (this.autoClaimKey === key) return;
    this.autoClaimKey = key;
    void this.claimBingo();
  }

  claimBingo = async (): Promise<void> => {
    const { round } = this.state;
    if (round.phase !== "live" || round.playerCartelas.length === 0) return;
    if (this.claiming) return;
    const candidate = this.findWinningCartela();
    if (!candidate) {
      haptic("error");
      this.showToast("Not a Bingo yet — mark more called numbers!", "error");
      return;
    }
    const { cartela, patterns } = candidate;
    this.claiming = true;
    try {
      const res = await this.service.claimBingo(patterns[0].label, cartela);
      if (this.disposed) return;
      if (res.ok) {
        haptic("success");
        this.showToast(
          `Bingo! You won ${formatNumber(res.prize ?? 0)} ETB with ${res.pattern ?? patterns[0].label}.`,
          "success",
        );
      } else {
        // Allow an automatic retry on the next snapshot if the claim failed
        // transiently; manual taps still work too.
        this.autoClaimKey = null;
        haptic("error");
        this.showToast(res.reason ?? "Could not claim Bingo.", "error");
      }
    } finally {
      this.claiming = false;
    }
  };

  /** Live screen "Leave": forfeits active cards / reservation and returns to the Lobby. */
  leaveGame = (): void => {
    haptic("medium");
    this.service.leaveRound();
    this.clearLiveCards();
    this.set({
      view: "lobby",
      tab: "game",
      selectedCartelas: [],
      activeCartela: null,
      card: null,
      marked: createEmptyMarks(),
    });
  };

  /** Live screen "Refresh": re-fetch the latest authoritative snapshot. */
  refreshRound = (): void => {
    haptic("light");
    this.service.sync();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.set({ refreshing: true });
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (!this.disposed) this.set({ refreshing: false });
    }, 450);
  };

  // ------------------------------------------------------------------ wallet

  /** Reload balance, ledger, payment requests and public config from the API. */
  refreshWallet = async (opts: { silent?: boolean } = {}): Promise<void> => {
    if (!this.account || this.disposed) return;
    const req = ++this.walletReqSeq;
    this.set({ walletLoading: true });
    const account = this.account;
    const [meRes, ledgerRes, paymentsRes, configRes] = await Promise.allSettled([
      account.me(),
      account.ledger(),
      account.payments(),
      this.state.config ? Promise.resolve(this.state.config) : account.config(),
    ]);
    if (this.disposed || req !== this.walletReqSeq) return;

    const patch: Partial<GameStoreState> = { walletLoading: false };
    const errors: unknown[] = [];
    if (meRes.status === "fulfilled") Object.assign(patch, normalizeWallet(meRes.value));
    else errors.push(meRes.reason);
    if (ledgerRes.status === "fulfilled") patch.ledger = ledgerRes.value;
    else errors.push(ledgerRes.reason);
    if (paymentsRes.status === "fulfilled") patch.payments = paymentsRes.value;
    else errors.push(paymentsRes.reason);
    if (configRes.status === "fulfilled") patch.config = configRes.value;
    else errors.push(configRes.reason);
    this.set(patch);

    if (!opts.silent && errors.length > 0) {
      this.showToast(this.errorMessage(errors[0], "Could not refresh your wallet."), "error");
    }
  };

  /** Reload the server-side round history for this player. */
  loadHistory = async (): Promise<void> => {
    if (!this.account || this.disposed) return;
    const req = ++this.historyReqSeq;
    this.set({ historyLoading: true });
    try {
      const history = await this.account.history();
      if (this.disposed || req !== this.historyReqSeq) return;
      this.set({ history, historyLoading: false });
    } catch {
      if (this.disposed || req !== this.historyReqSeq) return;
      this.set({ historyLoading: false });
    }
  };

  /** Deposits/withdrawals are handled from the Telegram bot menu. */
  openDeposit = (): void => {
    const bot = this.state.config?.botUsername;
    if (!bot) {
      this.showToast("Open the JAH BINGO Telegram bot menu to deposit or withdraw.", "info");
      return;
    }
    haptic("light");
    const url = `https://t.me/${bot}`;
    const wa = getWebApp();
    if (wa?.openTelegramLink) wa.openTelegramLink(url);
    else if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
  };

  // ----------------------------------------------------------------- cleanup

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeState();
    this.unsubscribeWallet();
    this.unsubscribeNotices();
    this.service.dispose();
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.listeners.clear();
  }
}

// ------------------------------------------------------------------ React glue

const GameContext = createContext<GameStore | null>(null);

export function GameProvider(props: {
  profile: ProfileInfo;
  balance: number;
  playBalance?: number;
  mainBalance?: number;
  service?: GameService;
  account?: AccountApi | null;
  children: ReactNode;
}) {
  const storeRef = useRef<GameStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new GameStore({
      profile: props.profile,
      balance: props.balance,
      playBalance: props.playBalance,
      mainBalance: props.mainBalance,
      service: props.service,
      account: props.account,
    });
  }
  useEffect(() => {
    const store = storeRef.current;
    return () => {
      store?.dispose();
    };
  }, []);
  return <GameContext.Provider value={storeRef.current}>{props.children}</GameContext.Provider>;
}

export function useGameStore(): GameStore {
  const store = useContext(GameContext);
  if (!store) throw new Error("useGameStore must be used inside <GameProvider>");
  return store;
}

export function useGame(): { state: GameStoreState; store: GameStore } {
  const store = useGameStore();
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return { state, store };
}
