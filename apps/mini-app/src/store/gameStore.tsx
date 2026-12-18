import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import {
  createDefaultGameService,
  type GameService,
  type RoundState,
  type Stake,
} from "../services/gameService";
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
import { haptic } from "../lib/telegram";

export type TabKey = "game" | "history" | "wallet" | "profile";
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
}

export interface HistoryEntry {
  id: string;
  gameId: string;
  startedAt: number;
  finishedAt: number;
  stake: number;
  cartela: number | null;
  status: "playing" | "won" | "lost";
  prize: number;
  pattern: string | null;
  winnerName: string | null;
}

export interface WalletTx {
  id: string;
  at: number;
  kind: "stake" | "win" | "bonus";
  amount: number;
  label: string;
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
  mainWallet: number;
  playWallet: number;
  stake: Stake;
  selectedCartela: number | null;
  /** The user's cartela for the current live/finished round (if playing). */
  card: BingoCard | null;
  marked: Marks;
  automatic: boolean;
  muted: boolean;
  history: HistoryEntry[];
  walletTx: WalletTx[];
  rulesOpen: boolean;
  toast: Toast | null;
  refreshing: boolean;
}

const KEY_HISTORY = "bingo433:history:v1";
const KEY_WALLET = "bingo433:play-wallet:v1";
const KEY_TX = "bingo433:wallet-tx:v1";
const KEY_SETTINGS = "bingo433:settings:v1";
const DEFAULT_PLAY_WALLET = 500;
const DEMO_TOPUP = 500;
const MAX_ENTRIES = 60;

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

function readPlayWallet(): number {
  try {
    const raw = localStorage.getItem(KEY_WALLET);
    if (raw === null) return DEFAULT_PLAY_WALLET;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : DEFAULT_PLAY_WALLET;
  } catch {
    return DEFAULT_PLAY_WALLET;
  }
}

function loadHistory(): HistoryEntry[] {
  const list = readJson<HistoryEntry[]>(KEY_HISTORY, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((e) => e && typeof e === "object" && typeof e.gameId === "string")
    .map((e) =>
      e.status === "playing"
        ? {
            ...e,
            status: "lost" as const,
            finishedAt: e.finishedAt || e.startedAt,
            winnerName: e.winnerName ?? "Round interrupted",
          }
        : e,
    )
    .slice(0, MAX_ENTRIES);
}

function loadWalletTx(): WalletTx[] {
  const list = readJson<WalletTx[]>(KEY_TX, []);
  return Array.isArray(list) ? list.slice(0, MAX_ENTRIES) : [];
}

function readSettings(): { automatic: boolean; muted: boolean } {
  const raw = readJson<{ automatic?: boolean; muted?: boolean }>(KEY_SETTINGS, {});
  return {
    automatic: typeof raw.automatic === "boolean" ? raw.automatic : true,
    muted: typeof raw.muted === "boolean" ? raw.muted : false,
  };
}

export class GameStore {
  private state: GameStoreState;
  private listeners = new Set<() => void>();
  private service: GameService;
  private unsubscribe: () => void;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  /** History entry created when the current live round started (if we joined). */
  private activeEntryId: string | null = null;

  constructor(opts: { profile: ProfileInfo; mainWallet: number; service?: GameService }) {
    this.service = opts.service ?? createDefaultGameService();
    const round = this.service.getState();
    const settings = readSettings();
    this.state = {
      profile: opts.profile,
      tab: "game",
      view: "lobby",
      round,
      mainWallet: opts.mainWallet,
      playWallet: readPlayWallet(),
      stake: round.stake,
      selectedCartela: round.playerCartela,
      card: round.playerCartela !== null ? generateCartela(round.playerCartela) : null,
      marked: createEmptyMarks(),
      automatic: settings.automatic,
      muted: settings.muted,
      history: loadHistory(),
      walletTx: loadWalletTx(),
      rulesOpen: false,
      toast: null,
      refreshing: false,
    };
    this.unsubscribe = this.service.subscribe((next) => this.onRound(next));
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

  private persistWallet(playWallet: number, walletTx: WalletTx[]): void {
    writeJson(KEY_WALLET, playWallet);
    writeJson(KEY_TX, walletTx);
  }

  private persistHistory(history: HistoryEntry[]): void {
    writeJson(KEY_HISTORY, history);
  }

  private persistSettings(): void {
    writeJson(KEY_SETTINGS, { automatic: this.state.automatic, muted: this.state.muted });
  }

  // ------------------------------------------------------ service event sync

  private onRound(next: RoundState): void {
    const prev = this.state.round;

    // Same round, same phase: a new call, a cartela pick, extra taken tiles...
    if (next.gameId === prev.gameId && next.phase === prev.phase) {
      if (next.phase === "live") {
        const grew = next.called.length > prev.called.length;
        let marked = this.state.marked;
        let card = this.state.card;
        if (next.playerCartela === null) {
          card = null;
        } else if (!card) {
          card = generateCartela(next.playerCartela);
          if (this.state.automatic) marked = marksFromCalled(card, next.called);
        }
        if (grew && card) {
          const latest = next.called[next.called.length - 1];
          if (latest !== undefined) {
            if (this.state.automatic) marked = applyCalledNumbers(marked, card, [latest]);
            announceBall(latest, this.state.muted);
          }
        }
        this.set({ round: next, marked, card });
        return;
      }
      this.set({ round: next });
      return;
    }

    // Registration window closed -> the live round starts.
    if (next.phase === "live" && prev.phase === "registration") {
      const joined = next.playerCartela !== null;
      let playWallet = this.state.playWallet;
      let walletTx = this.state.walletTx;
      let history = this.state.history;
      const card = next.playerCartela !== null ? generateCartela(next.playerCartela) : null;
      const marked = card && this.state.automatic ? marksFromCalled(card, next.called) : createEmptyMarks();
      this.activeEntryId = null;

      if (joined && card) {
        playWallet = Math.max(0, playWallet - next.stake);
        const entry: HistoryEntry = {
          id: `h-${next.gameId}`,
          gameId: next.gameId,
          startedAt: next.liveStartedAt ?? Date.now(),
          finishedAt: 0,
          stake: next.stake,
          cartela: next.playerCartela,
          status: "playing",
          prize: 0,
          pattern: null,
          winnerName: null,
        };
        history = [entry, ...history.filter((e) => e.id !== entry.id)].slice(0, MAX_ENTRIES);
        this.activeEntryId = entry.id;
        walletTx = [
          {
            id: `tx-${next.gameId}-stake`,
            at: Date.now(),
            kind: "stake" as const,
            amount: -next.stake,
            label: `Entry • Cartela #${next.playerCartela} • ${next.gameId}`,
          },
          ...walletTx,
        ].slice(0, MAX_ENTRIES);
        this.persistWallet(playWallet, walletTx);
        this.persistHistory(history);
      }

      this.set({
        round: next,
        view: this.state.view === "cartela" ? "live" : this.state.view,
        selectedCartela: null,
        card,
        marked,
        stake: next.stake,
        playWallet,
        walletTx,
        history,
      });
      return;
    }

    // Live round finished (either the user claimed Bingo or a bot won).
    if (next.phase === "finished" && prev.phase === "live") {
      let { history, playWallet, walletTx } = this.state;
      const entryId = this.activeEntryId;
      this.activeEntryId = null;

      if (entryId) {
        const winner = next.winner;
        const won = winner?.kind === "you";
        history = history.map((e) =>
          e.id === entryId
            ? {
                ...e,
                status: won ? ("won" as const) : ("lost" as const),
                finishedAt: next.finishedAt ?? Date.now(),
                prize: won && winner ? winner.prize : 0,
                pattern: won && winner ? winner.pattern : null,
                winnerName: winner?.name ?? null,
              }
            : e,
        );
        if (won && winner) {
          playWallet += winner.prize;
          walletTx = [
            {
              id: `tx-${next.gameId}-win`,
              at: Date.now(),
              kind: "win" as const,
              amount: winner.prize,
              label: `Bingo! ${winner.pattern} • ${next.gameId}`,
            },
            ...walletTx,
          ].slice(0, MAX_ENTRIES);
        }
        this.persistWallet(playWallet, walletTx);
        this.persistHistory(history);
      }

      this.set({ round: next, history, playWallet, walletTx });
      return;
    }

    // A fresh registration window opened after the result pause.
    if (next.phase === "registration" && prev.phase === "finished") {
      const wasLiveView = this.state.view === "live";
      this.activeEntryId = null;
      this.set({
        round: next,
        view: wasLiveView ? "cartela" : this.state.view,
        selectedCartela: null,
        card: null,
        marked: createEmptyMarks(),
        stake: next.stake,
      });
      return;
    }

    // Fallback: keep the snapshot in sync.
    this.set({ round: next });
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

  // ----------------------------------------------------------------- navigation

  setTab = (tab: TabKey): void => {
    haptic("select");
    this.set({ tab });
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
    if (this.state.playWallet < stake) {
      haptic("error");
      this.showToast("Not enough Play Wallet credits — top up in the Wallet tab.", "error");
      this.set({ tab: "wallet" });
      return;
    }
    const round = this.service.getState();
    this.service.setStake(stake);
    if (round.phase === "registration") {
      this.set({ stake, tab: "game", view: "cartela" });
    } else {
      // A round is already in progress: watch it (existing players keep their card).
      this.set({ stake, tab: "game", view: "live" });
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
    if (round.phase !== "registration") return;
    if (round.botCartelas[cartela]) {
      haptic("error");
      return;
    }
    haptic("select");
    const next = this.state.selectedCartela === cartela ? null : cartela;
    this.service.selectCartela(next);
    this.set({ selectedCartela: next });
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

  claimBingo = (): void => {
    const { round, card, marked } = this.state;
    if (round.phase !== "live" || !card || round.playerCartela === null) return;
    const patterns = findWinningPatterns(marked);
    if (patterns.length === 0) {
      haptic("error");
      this.showToast("Not a Bingo yet — mark more called numbers!", "error");
      return;
    }
    const res = this.service.claimBingo(patterns[0].label);
    if (res.ok) {
      haptic("success");
      this.showToast(`Bingo! You won ${res.prize} coins with ${res.pattern}.`, "success");
    } else {
      haptic("error");
      this.showToast(res.reason ?? "Could not claim Bingo.", "error");
    }
  };

  /** Live screen "Leave": forfeit an active card and return to the Lobby. */
  leaveGame = (): void => {
    haptic("medium");
    const { round, history } = this.state;
    if (round.phase === "live" && this.activeEntryId) {
      const entryId = this.activeEntryId;
      this.activeEntryId = null;
      const nextHistory = history.map((e) =>
        e.id === entryId && e.status === "playing"
          ? {
              ...e,
              status: "lost" as const,
              finishedAt: Date.now(),
              winnerName: "Left the round",
            }
          : e,
      );
      this.persistHistory(nextHistory);
      this.service.leaveRound();
      this.set({ history: nextHistory, view: "lobby", tab: "game" });
      return;
    }
    this.service.leaveRound();
    this.set({ view: "lobby", tab: "game" });
  };

  /** Live screen "Refresh": re-fetch the latest snapshot from the service. */
  refreshRound = (): void => {
    haptic("light");
    this.service.sync();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.set({ refreshing: true });
    this.refreshTimer = setTimeout(() => this.set({ refreshing: false }), 450);
  };

  // ------------------------------------------------------------------ wallet

  addDemoBonus = (): void => {
    haptic("success");
    const playWallet = this.state.playWallet + DEMO_TOPUP;
    const walletTx = [
      {
        id: `tx-bonus-${Date.now()}`,
        at: Date.now(),
        kind: "bonus" as const,
        amount: DEMO_TOPUP,
        label: "Demo top-up",
      },
      ...this.state.walletTx,
    ].slice(0, MAX_ENTRIES);
    this.persistWallet(playWallet, walletTx);
    this.set({ playWallet, walletTx });
    this.showToast(`+${DEMO_TOPUP} play credits added (demo).`, "success");
  };

  // ----------------------------------------------------------------- cleanup

  dispose(): void {
    this.unsubscribe();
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
  mainWallet: number;
  service?: GameService;
  children: ReactNode;
}) {
  const storeRef = useRef<GameStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new GameStore({
      profile: props.profile,
      mainWallet: props.mainWallet,
      service: props.service,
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
