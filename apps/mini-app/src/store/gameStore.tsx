import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { BingoHistoryEntry, LedgerEntryView, PublicConfig } from "@bingo/shared";
import { createDefaultGameService, type GameService, type RoundState, type Stake } from "../services/gameService";
import { ApiError, type AccountApi, type PaymentRequestView } from "../lib/api";
import { announceBall, primeAudio, stopAnnouncements } from "../utils/announcer";
import {
  applyCalledNumbers,
  createEmptyMarks,
  findWinningPatterns,
  generateCartela,
  marksFromCalled,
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
  /** Authoritative wallet balance from the backend (used for every stake). */
  balance: number;
  stake: Stake;
  selectedCartela: number | null;
  /** The user's cartela for the current live/finished round (if playing). */
  card: BingoCard | null;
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
  dailyBonusBusy: boolean;
  rulesOpen: boolean;
  toast: Toast | null;
  refreshing: boolean;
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

export interface GameStoreOptions {
  profile: ProfileInfo;
  /** Starting balance from the login response (kept live by wallet pushes/API). */
  balance: number;
  service?: GameService;
  account?: AccountApi | null;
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
  private disposed = false;

  constructor(opts: GameStoreOptions) {
    this.service = opts.service ?? createDefaultGameService();
    this.account = opts.account ?? null;
    const round = this.service.getState();
    const settings = readSettings();

    // Resume immediately if the service already knows the current round
    // (a live/finished round opens the live screen, a reservation opens the
    // cartela picker); otherwise wait for the first server snapshot.
    let view: GameView = "lobby";
    let card: BingoCard | null = null;
    let marked: Marks = createEmptyMarks();
    let selectedCartela: number | null = null;
    if (round.roundNo > 0) {
      if (round.phase === "registration") {
        selectedCartela = round.playerCartela;
        if (selectedCartela !== null) view = "cartela";
      } else {
        view = "live";
        card = round.playerCartela !== null ? generateCartela(round.playerCartela) : null;
        marked = card ? marksFromCalled(card, round.called) : createEmptyMarks();
      }
    }

    this.state = {
      profile: opts.profile,
      tab: "game",
      view,
      round,
      balance: Math.max(0, Math.round(Number.isFinite(opts.balance) ? opts.balance : 0)),
      stake: round.stake,
      selectedCartela,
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
      dailyBonusBusy: false,
      rulesOpen: false,
      toast: null,
      refreshing: false,
    };

    this.unsubscribeState = this.service.subscribe((next) => this.onRound(next));
    this.unsubscribeWallet = this.service.subscribeWallet((balance) => {
      if (this.disposed || !Number.isFinite(balance) || balance < 0) return;
      this.set({ balance: Math.round(balance) });
    });
    this.unsubscribeNotices = this.service.subscribeNotices((notice) => {
      if (this.disposed) return;
      this.showToast(notice.message, notice.code === "INSUFFICIENT_FUNDS" ? "error" : "info");
    });

    if (this.account) {
      void this.refreshWallet();
      void this.loadHistory();
    }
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
    writeJson(KEY_SETTINGS, { automatic: this.state.automatic, muted: this.state.muted });
  }

  // ------------------------------------------------------ service event sync

  private onRound(next: RoundState): void {
    if (this.disposed) return;
    if (next.roundNo <= 0) {
      // Blank placeholder while a stake table snapshot is still in flight.
      if (next.stake !== this.state.round.stake) {
        this.set({ round: next, stake: next.stake, selectedCartela: null, card: null, marked: createEmptyMarks() });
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
      this.set({ round: next, selectedCartela: next.playerCartela });
      return;
    }

    if (next.phase === "live") {
      let card = this.state.card;
      let marked = this.state.marked;
      const grew = next.called.length > prev.called.length;
      const newCalls = grew ? next.called.slice(prev.called.length) : [];

      if (next.playerCartela === null) {
        card = null;
        marked = createEmptyMarks();
      } else {
        if (!card || prev.playerCartela !== next.playerCartela) {
          card = generateCartela(next.playerCartela);
          marked = this.state.automatic ? marksFromCalled(card, next.called) : createEmptyMarks();
        } else if (grew) {
          if (this.state.automatic) marked = applyCalledNumbers(marked, card, newCalls);
          const latest = newCalls[newCalls.length - 1];
          if (latest !== undefined) announceBall(latest, this.state.muted);
        }
      }
      this.set({ round: next, card, marked });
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
      } else if (next.playerCartela !== null) {
        view = "cartela";
      } else if (firstSnapshot || tableSwitch) {
        // Reload with no reservation -> lobby; a Play button press set the
        // view to cartela before switching tables, so preserve that intent.
        view = currentView === "cartela" ? "cartela" : "lobby";
      }
      this.set({
        round: next,
        stake: next.stake,
        view,
        selectedCartela: next.playerCartela,
        card: null,
        marked: createEmptyMarks(),
      });
      return;
    }

    // Live or finished round.
    const card = next.playerCartela !== null ? generateCartela(next.playerCartela) : null;
    const freshStart = !firstSnapshot && !tableSwitch && prev.phase === "registration";
    // Resume restores daubs from the called list; a fresh start respects the
    // Automatic toggle (manual players begin with an empty card).
    const marked = card
      ? this.state.automatic || !freshStart
        ? marksFromCalled(card, next.called)
        : createEmptyMarks()
      : createEmptyMarks();

    let view: GameView = currentView;
    if (firstSnapshot || tableSwitch) view = "live";
    else if (currentView === "cartela" || currentView === "live") view = "live";

    this.set({
      round: next,
      stake: next.stake,
      view,
      selectedCartela: null,
      card,
      marked,
    });

    if (next.phase === "finished" && prev.phase === "live") {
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

  /** Lobby -> stake chosen. Opens cartela selection, or live view if a round is on. */
  play = (stake: Stake): void => {
    haptic("medium");
    primeAudio();
    if (this.state.balance < stake) {
      haptic("error");
      this.showToast("Not enough coins — claim your daily bonus or deposit in the Wallet tab.", "error");
      this.set({ tab: "wallet" });
      void this.refreshWallet({ silent: true });
      return;
    }

    const activeStake = this.service.getState().stake;
    if (activeStake !== stake) {
      // Set the intent first so the synchronous table-switch snapshot handler
      // opens the correct screen for the new stake.
      this.set({ stake, tab: "game", view: "cartela", selectedCartela: null });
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
      this.set({ view: "cartela", selectedCartela: round.playerCartela });
      return;
    }
    this.set({ view: "live" });
    if (this.state.card === null && round.playerCartela !== null) {
      const card = generateCartela(round.playerCartela);
      this.set({ card, marked: marksFromCalled(card, round.called) });
    }
  };

  backToLobby = (): void => {
    haptic("light");
    this.service.selectCartela(null);
    this.set({ view: "lobby", selectedCartela: null });
  };

  // -------------------------------------------------------------- cartela pick

  selectCartela = (cartela: number): void => {
    const round = this.service.getState();
    if (round.phase !== "registration" || round.roundNo <= 0) return;
    if (round.botCartelas[cartela]) {
      haptic("error");
      return;
    }
    haptic("select");
    const next = this.state.selectedCartela === cartela ? null : cartela;
    // Optimistic highlight; the next authoritative snapshot confirms or reverts it.
    this.set({ selectedCartela: next });
    this.service.selectCartela(next);
  };

  refreshCartelas = (): void => {
    haptic("light");
    this.service.refreshTaken();
  };

  // -------------------------------------------------------------------- live

  toggleAutomatic = (): void => {
    const automatic = !this.state.automatic;
    haptic("select");
    let marked = this.state.marked;
    if (automatic && this.state.round.phase === "live" && this.state.card) {
      marked = marksFromCalled(this.state.card, this.state.round.called);
    }
    this.set({ automatic, marked });
    this.persistSettings();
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
    const { round, card, marked, automatic } = this.state;
    if (round.phase !== "live" || !card || round.playerCartela === null) return;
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
    const next = marked.map((r) => r.slice());
    next[row][col] = !next[row][col];
    this.set({ marked: next });
  };

  claimBingo = async (): Promise<void> => {
    const { round, card, marked } = this.state;
    if (round.phase !== "live" || !card || round.playerCartela === null) return;
    const patterns = findWinningPatterns(marked);
    if (patterns.length === 0) {
      haptic("error");
      this.showToast("Not a Bingo yet — mark more called numbers!", "error");
      return;
    }
    if (this.claiming) return;
    this.claiming = true;
    try {
      const res = await this.service.claimBingo(patterns[0].label);
      if (this.disposed) return;
      if (res.ok) {
        haptic("success");
        this.showToast(
          `Bingo! You won ${formatNumber(res.prize ?? 0)} coins with ${res.pattern ?? patterns[0].label}.`,
          "success",
        );
      } else {
        haptic("error");
        this.showToast(res.reason ?? "Could not claim Bingo.", "error");
      }
    } finally {
      this.claiming = false;
    }
  };

  /** Live screen "Leave": forfeits an active card / reservation and returns to the Lobby. */
  leaveGame = (): void => {
    haptic("medium");
    this.service.leaveRound();
    this.set({
      view: "lobby",
      tab: "game",
      selectedCartela: null,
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
    if (meRes.status === "fulfilled") patch.balance = Math.max(0, Math.round(meRes.value.balance));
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

  /** Claim today's daily bonus (once per UTC day, credited by the backend). */
  claimDailyBonus = async (): Promise<void> => {
    if (!this.account) {
      this.showToast("Wallet is not connected.", "error");
      return;
    }
    if (this.state.dailyBonusBusy) return;
    haptic("light");
    this.set({ dailyBonusBusy: true });
    try {
      const res = await this.account.dailyBonus();
      if (this.disposed) return;
      haptic("success");
      this.set({ balance: Math.max(0, Math.round(res.balance)) });
      this.showToast(`+${formatNumber(res.amount)} daily bonus credited.`, "success");
      void this.refreshWallet({ silent: true });
    } catch (err) {
      haptic("error");
      this.showToast(this.errorMessage(err, "Could not claim the daily bonus."), "error");
    } finally {
      if (!this.disposed) this.set({ dailyBonusBusy: false });
    }
  };

  /** Deposits/withdrawals are handled from the Telegram bot menu. */
  openDeposit = (): void => {
    const bot = this.state.config?.botUsername;
    if (!bot) {
      this.showToast("Open the 433Bingo Telegram bot menu to deposit or withdraw.", "info");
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
  service?: GameService;
  account?: AccountApi | null;
  children: ReactNode;
}) {
  const storeRef = useRef<GameStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new GameStore({
      profile: props.profile,
      balance: props.balance,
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
