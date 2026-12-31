import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BingoHistoryEntry, LedgerEntryView, PublicConfig, WalletBalances } from "@bingo/shared";
import { GameStore, type GameStoreState, type ProfileInfo } from "../src/store/gameStore";
import {
  MockGameService,
  type ClaimResult,
  type GameService,
  type RoundState,
  type ServiceNotice,
  type Stake,
} from "../src/services/gameService";
import { ApiError, type AccountApi, type PaymentRequestView } from "../src/lib/api";
import {
  CARTELA_COUNT,
  createEmptyMarks,
  findWinningPatterns,
  generateCartela,
  isCellDaubed,
  marksFromCalled,
} from "../src/utils/bingo";

const announcerMocks = vi.hoisted(() => ({
  announceBall: vi.fn(),
  announceBingo: vi.fn(),
  primeAudio: vi.fn(),
  stopAnnouncements: vi.fn(),
}));

vi.mock("../src/utils/announcer", () => announcerMocks);

const PROFILE: ProfileInfo = {
  id: "u1",
  telegramId: 123,
  firstName: "Tester",
  lastName: null,
  username: "tester",
  photoUrl: null,
};

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  clear(): void {
    this.data.clear();
  }
}

function blankRound(stake: Stake = 10): RoundState {
  return {
    roundNo: 0,
    gameId: "BB------",
    phase: "registration",
    stake,
    registrationEndsAt: 0,
    liveStartedAt: null,
    finishedAt: null,
    nextRoundAt: null,
    called: [],
    botCartelas: {},
    players: [],
    playerCartelas: [],
    derash: 0,
    winner: null,
  };
}

/** Controllable transport double: tests decide exactly which snapshots arrive. */
class FakeGameService implements GameService {
  private state: RoundState = blankRound();
  private stateListeners = new Set<(state: RoundState) => void>();
  private walletListeners = new Set<(wallet: WalletBalances) => void>();
  private noticeListeners = new Set<(notice: ServiceNotice) => void>();
  readonly stakes: Stake[] = [];
  readonly selections: (number | null)[] = [];
  readonly claims: Array<{ pattern: string; cartela?: number }> = [];
  refreshCalls = 0;
  leaveCalls = 0;
  syncCalls = 0;
  disposed = false;
  claimResult: ClaimResult = { ok: true, prize: 30, pattern: "Row 1" };
  onClaim: (() => void) | null = null;

  getState(): RoundState {
    return this.state;
  }
  subscribe(listener: (state: RoundState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }
  subscribeWallet(listener: (wallet: WalletBalances) => void): () => void {
    this.walletListeners.add(listener);
    return () => this.walletListeners.delete(listener);
  }
  subscribeNotices(listener: (notice: ServiceNotice) => void): () => void {
    this.noticeListeners.add(listener);
    return () => this.noticeListeners.delete(listener);
  }
  setStake(stake: Stake): void {
    this.stakes.push(stake);
    this.state = { ...this.state, stake };
    this.emitState(this.state);
  }
  selectCartela(cartela: number | null): void {
    this.selections.push(cartela);
  }
  refreshTaken(): void {
    this.refreshCalls += 1;
  }
  async claimBingo(pattern: string, cartela?: number): Promise<ClaimResult> {
    this.claims.push({ pattern, cartela });
    this.onClaim?.();
    return this.claimResult;
  }
  leaveRound(): void {
    this.leaveCalls += 1;
  }
  sync(): void {
    this.syncCalls += 1;
  }
  dispose(): void {
    this.disposed = true;
    this.stateListeners.clear();
    this.walletListeners.clear();
    this.noticeListeners.clear();
  }
  emitState(state: RoundState): void {
    this.state = state;
    for (const listener of [...this.stateListeners]) listener(state);
  }
  emitWallet(wallet: number | WalletBalances): void {
    const payload: WalletBalances =
      typeof wallet === "number" ? { balance: wallet, playBalance: 0, mainBalance: wallet } : wallet;
    for (const listener of [...this.walletListeners]) listener(payload);
  }
  emitNotice(notice: ServiceNotice): void {
    for (const listener of [...this.noticeListeners]) listener(notice);
  }
}

function makeMockService(): MockGameService {
  return new MockGameService({
    registrationMs: 1_000,
    callMinMs: 100,
    callMaxMs: 100,
    finishedMs: 200,
    // Keep bots from ending the round while the store tests drive a manual claim.
    botFinishedMs: 10_000,
    rng: () => 0.42,
  });
}

function firstFree(service: MockGameService): number {
  const { botCartelas } = service.getState();
  for (let n = 1; n <= CARTELA_COUNT; n += 1) {
    if (!botCartelas[n]) return n;
  }
  throw new Error("No free cartela");
}

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

const LEDGER: LedgerEntryView[] = [
  {
    id: "l1",
    type: "signup_grant",
    amount: 10,
    balanceAfter: 10,
    walletKind: "play",
    gameId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

const HISTORY: BingoHistoryEntry[] = [
  {
    gameId: "BBHIST01",
    startedAt: "2026-01-01T10:00:00.000Z",
    finishedAt: "2026-01-01T10:02:00.000Z",
    stake: 10,
    cartela: 38,
    status: "won",
    prize: 120,
    pattern: "Row 2",
    winnerName: "You",
  },
];

const PAYMENTS: PaymentRequestView[] = [
  {
    id: "p1",
    kind: "deposit",
    method: "telebirr",
    phone: "0912345678",
    amount: 100,
    reference: "REF1",
    status: "pending",
    note: null,
    createdAt: "2026-01-01T11:00:00.000Z",
  },
];

const CONFIG: PublicConfig = { botUsername: "bingo_bot", startingGrant: 10, referralBonus: 100 };

function makeAccount(overrides: Partial<AccountApi> = {}) {
  let serverWallet: WalletBalances = { balance: 777, playBalance: 0, mainBalance: 777 };
  const account: AccountApi = {
    me: vi.fn(async () => ({
      user: {
        id: "u1",
        telegramId: 123,
        firstName: "Tester",
        lastName: null,
        username: "tester",
        language: "en",
        role: "player",
        referralCode: "ABC123",
        phone: null,
      },
      ...serverWallet,
    })),
    ledger: vi.fn(async () => LEDGER),
    history: vi.fn(async () => HISTORY),
    payments: vi.fn(async () => PAYMENTS),
    config: vi.fn(async () => CONFIG),
    ...overrides,
  };
  return {
    account,
    setServerBalance: (n: number) => (serverWallet = { balance: n, playBalance: 0, mainBalance: n }),
    setServerWallet: (wallet: WalletBalances) => (serverWallet = wallet),
  };
}

let store: GameStore | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", new MemoryStorage());
  announcerMocks.announceBall.mockClear();
  announcerMocks.announceBingo.mockClear();
  announcerMocks.primeAudio.mockClear();
  announcerMocks.stopAnnouncements.mockClear();
});

afterEach(() => {
  store?.dispose();
  store = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GameStore resume & real-time sync", () => {
  it("resumes a live round from the first server snapshot with card and marks restored", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    expect(store.getState().view).toBe("lobby");

    const card = generateCartela(38);
    const called = [card[0][0], card[0][1], 75];
    service.emitState({
      ...blankRound(),
      roundNo: 7,
      gameId: "BBABC123",
      phase: "live",
      registrationEndsAt: 1_000,
      liveStartedAt: 2_000,
      called,
      botCartelas: { 4: "Abebe" },
      players: [
        { id: "u1", name: "Tester", cartela: 38, isYou: true },
        { id: "bot-4", name: "Abebe", cartela: 4, isYou: false },
      ],
      playerCartelas: [38],
      derash: 40,
    });

    let state = store.getState();
    expect(state.view).toBe("live");
    expect(state.activeCartela).toBe(38);
    expect(state.card).toEqual(card);
    expect(state.round.playerCartelas).toEqual([38]);
    expect(isCellDaubed(state.marked, 0, 0)).toBe(true);
    expect(isCellDaubed(state.marked, 0, 1)).toBe(true);
    // Resume does not invent local history or move the wallet.
    expect(state.history).toHaveLength(0);
    expect(state.balance).toBe(500);

    // Finished round stays on the live screen so the player sees the result modal.
    service.emitState({
      ...state.round,
      phase: "finished",
      finishedAt: 3_000,
      nextRoundAt: 11_000,
      winner: { kind: "you", name: "Tester", cartela: 38, pattern: "Row 1", prize: 40 },
    });
    state = store.getState();
    expect(state.view).toBe("live");
    expect(state.round.winner).toMatchObject({ kind: "you", prize: 40 });
    expect(state.round.nextRoundAt).toBe(11_000);
    expect(state.winnerDismissed).toBe(false);
    expect(state.balance).toBe(500);

    // Wallet balance only changes when the backend says so.
    service.emitWallet(540);
    expect(store.getState().balance).toBe(540);
    expect(store.getState().playBalance).toBe(0);
    expect(store.getState().mainBalance).toBe(540);

    // Split pushes update Play and Main wallets independently.
    service.emitWallet({ balance: 45, playBalance: 15, mainBalance: 30 });
    expect(store.getState().balance).toBe(45);
    expect(store.getState().playBalance).toBe(15);
    expect(store.getState().mainBalance).toBe(30);
  });

  it("resumes a cartela reservation and otherwise waits on the lobby", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });

    service.emitState({ ...blankRound(), roundNo: 2, gameId: "BBREG001", registrationEndsAt: 5_000 });
    expect(store.getState().view).toBe("lobby");
    expect(store.getState().selectedCartelas).toEqual([]);

    service.emitState({
      ...blankRound(),
      roundNo: 3,
      gameId: "BBRES001",
      registrationEndsAt: 5_000,
      playerCartelas: [42, 77],
    });
    expect(store.getState().view).toBe("cartela");
    expect(store.getState().selectedCartelas).toEqual([42, 77]);
    expect(store.getState().activeCartela).toBeNull();
    expect(store.getState().card).toBeNull();
  });

  it("auto-daubs new calls, announces them, reacts to wallet pushes and resets on the next registration", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    const card = generateCartela(38);

    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBLIVE01",
      phase: "live",
      liveStartedAt: 1_000,
      called: [card[0][0]],
      playerCartelas: [38],
      derash: 30,
    });
    service.emitState({
      ...service.getState(),
      called: [card[0][0], card[1][1]],
    });
    const live = store.getState();
    expect(isCellDaubed(live.marked, 0, 0)).toBe(true);
    expect(isCellDaubed(live.marked, 1, 1)).toBe(true);
    expect(store.getState().round.called).toHaveLength(2);

    service.emitNotice({ code: "INSUFFICIENT_FUNDS", message: "Not enough ETB to join this round." });
    expect(store.getState().toast).toMatchObject({
      tone: "error",
      text: "Not enough ETB to join this round.",
    });

    // Next round after the result pause opens registration -> cartela screen.
    service.emitState({
      ...live.round,
      phase: "finished",
      finishedAt: 4_000,
      nextRoundAt: 12_000,
      winner: { kind: "other", name: "Abebe", cartela: 4, pattern: "Row 3", prize: 30 },
    });
    service.emitState({ ...blankRound(), roundNo: 2, gameId: "BBNEXT01", registrationEndsAt: 9_000 });
    const next = store.getState();
    expect(next.view).toBe("cartela");
    expect(next.card).toBeNull();
    expect(next.activeCartela).toBeNull();
    expect(next.selectedCartelas).toEqual([]);
    expect(next.marked).toEqual(createEmptyMarks());
    expect(next.winnerDismissed).toBe(false);
  });

  it("syncs optimistic cartela picks with the authoritative snapshot and prevents selecting taken cartelas", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBREG002",
      registrationEndsAt: 5_000,
      botCartelas: { 5: "Abebe", 9: "Sara" },
    });

    store.selectCartela(5);
    expect(store.getState().selectedCartelas).toEqual([]);
    expect(service.selections).toHaveLength(0);

    store.selectCartela(38);
    expect(store.getState().selectedCartelas).toEqual([38]);
    expect(service.selections).toEqual([38]);

    // Server confirms the reservation.
    service.emitState({ ...service.getState(), playerCartelas: [38] });
    expect(store.getState().selectedCartelas).toEqual([38]);

    store.selectCartela(12);
    expect(store.getState().selectedCartelas).toEqual([38, 12]);
    expect(service.selections).toEqual([38, 12]);

    // Selecting an already held cartela toggles it off.
    store.selectCartela(12);
    expect(store.getState().selectedCartelas).toEqual([38]);
    expect(service.selections).toEqual([38, 12, 12]);

    // Another player wins the race: server snapshot has no reservation -> revert.
    service.emitState({ ...service.getState(), playerCartelas: [] });
    expect(store.getState().selectedCartelas).toEqual([]);
  });

  it("blocks cartela picks the total balance cannot cover and shows a low-balance error", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 10, service });
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBREG004",
      registrationEndsAt: 5_000,
    });
    store.play(10);
    expect(store.getState().view).toBe("cartela");

    store.selectCartela(38);
    expect(store.getState().selectedCartelas).toEqual([38]);
    expect(service.selections).toEqual([38]);

    // Second cartela would cost 20 ETB total, but the wallet only has 10 ETB.
    store.selectCartela(12);
    expect(store.getState().selectedCartelas).toEqual([38]);
    expect(service.selections).toEqual([38]);
    expect(store.getState().toast).toMatchObject({ tone: "error" });
    expect(store.getState().toast?.text).toContain("Low balance");
    expect(store.getState().toast?.text).toContain("2 cartelas");
    expect(store.getState().toast?.text).toContain("20 ETB");

    // Unselecting an owned cartela is always allowed, even with a low balance.
    store.selectCartela(38);
    expect(store.getState().selectedCartelas).toEqual([]);
    expect(service.selections).toEqual([38, 38]);
  });

  it("caps selection at three cartelas and sends a null clear from backToLobby", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBREG003",
      registrationEndsAt: 5_000,
      botCartelas: { 5: "Abebe" },
    });
    store.play(10);
    expect(store.getState().view).toBe("cartela");

    store.selectCartela(38);
    store.selectCartela(12);
    store.selectCartela(15);
    expect(store.getState().selectedCartelas).toEqual([38, 12, 15]);
    store.selectCartela(41);
    expect(store.getState().selectedCartelas).toEqual([38, 12, 15]);
    expect(service.selections).toEqual([38, 12, 15]);
    expect(store.getState().toast).toMatchObject({ tone: "info" });
    expect(store.getState().toast?.text).toContain("3 cartelas");

    store.backToLobby();
    expect(store.getState().view).toBe("lobby");
    expect(store.getState().selectedCartelas).toEqual([]);
    expect(service.selections).toEqual([38, 12, 15, null]);
  });

  it("re-arms the winner announcement for each new finished round until dismissed", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBWIN001",
      phase: "live",
      liveStartedAt: 1_000,
      playerCartelas: [38],
    });
    service.emitState({
      ...service.getState(),
      phase: "finished",
      finishedAt: 2_000,
      nextRoundAt: 10_000,
      winner: { kind: "other", name: "Abebe", cartela: 12, pattern: "Row 2", prize: 20 },
    });
    expect(store.getState().view).toBe("live");
    expect(store.getState().winnerDismissed).toBe(false);
    expect(store.getState().round.winner).toMatchObject({
      kind: "other",
      name: "Abebe",
      cartela: 12,
      pattern: "Row 2",
      prize: 20,
    });

    store.dismissWinner();
    expect(store.getState().winnerDismissed).toBe(true);
    // A re-broadcast of the same finished snapshot does not re-open the modal.
    service.emitState({ ...service.getState() });
    expect(store.getState().winnerDismissed).toBe(true);

    service.emitState({ ...blankRound(), roundNo: 2, gameId: "BBWIN002", registrationEndsAt: 12_000 });
    expect(store.getState().winnerDismissed).toBe(false);
    service.emitState({
      ...blankRound(),
      roundNo: 2,
      gameId: "BBWIN002",
      phase: "live",
      liveStartedAt: 13_000,
    });
    service.emitState({
      ...service.getState(),
      phase: "finished",
      finishedAt: 14_000,
      nextRoundAt: 22_000,
      winner: { kind: "other", name: "Sara", cartela: 7, pattern: "Column N", prize: 10 },
    });
    expect(store.getState().winnerDismissed).toBe(false);
    expect(store.getState().round.winner).toMatchObject({ name: "Sara", cartela: 7 });
  });

  it("holds multiple live cartelas, switches the active card and auto-claims a winning cartela", async () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    const cardA = generateCartela(38);
    const cardB = generateCartela(41);
    const row = cardB[1];

    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBTWO001",
      phase: "live",
      liveStartedAt: 1_000,
      called: [],
      botCartelas: {},
      players: [
        { id: "u1:38", name: "Tester", cartela: 38, isYou: true },
        { id: "u1:41", name: "Tester", cartela: 41, isYou: true },
      ],
      playerCartelas: [38, 41],
      derash: 40,
    });

    expect(store.getState().activeCartela).toBe(38);
    expect(store.getState().card).toEqual(cardA);
    expect(store.getState().round.playerCartelas).toEqual([38, 41]);

    // Unowned cartelas cannot become active.
    store.setActiveCartela(7);
    expect(store.getState().activeCartela).toBe(38);

    store.setActiveCartela(41);
    expect(store.getState().activeCartela).toBe(41);
    expect(store.getState().card).toEqual(cardB);
    expect(findWinningPatterns(store.getState().marked)).toEqual([]);

    // Switching back and forth keeps each cartela's marks.
    store.setActiveCartela(38);
    expect(store.getState().activeCartela).toBe(38);
    expect(store.getState().card).toEqual(cardA);

    // A new call completes a line on the other cartela (#41): the store
    // presses BINGO automatically for the winning cartela.
    service.claimResult = { ok: true, prize: 40, pattern: "Row 2" };
    service.emitState({ ...service.getState(), called: [...row] });
    await flush();
    expect(service.claims).toEqual([{ pattern: "Row 2", cartela: 41 }]);
    expect(store.getState().toast).toMatchObject({ tone: "success" });
    expect(store.getState().toast?.text).toContain("Bingo! You won 40 ETB");

    // Re-broadcasting the same snapshot does not submit a duplicate claim.
    service.emitState({ ...service.getState() });
    await flush();
    expect(service.claims).toHaveLength(1);
  });

  it("auto-claims after the final manual daub when Automatic is off", async () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    const card = generateCartela(38);
    const row = card[0];

    store.toggleAutomatic();
    expect(store.getState().automatic).toBe(false);
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBMANUAL",
      phase: "live",
      liveStartedAt: 1_000,
      called: [],
      playerCartelas: [38],
      derash: 30,
    });
    service.emitState({ ...service.getState(), called: [...row] });
    expect(store.getState().marked).toEqual(createEmptyMarks());
    expect(service.claims).toEqual([]);

    for (let col = 0; col < 4; col += 1) {
      store.tapCell(0, col);
    }
    expect(service.claims).toEqual([]);
    expect(findWinningPatterns(store.getState().marked)).toEqual([]);

    service.claimResult = { ok: true, prize: 30, pattern: "Row 1" };
    store.tapCell(0, 4);
    await flush();
    expect(service.claims).toEqual([{ pattern: "Row 1", cartela: 38 }]);
    expect(store.getState().toast).toMatchObject({ tone: "success" });
    expect(store.getState().toast?.text).toContain("Bingo! You won 30 ETB");
  });

  it("shows an error and skips the service when claiming without a line", async () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBNOWIN1",
      phase: "live",
      liveStartedAt: 1_000,
      called: [],
      playerCartelas: [38],
      derash: 10,
    });
    await store.claimBingo();
    expect(service.claims).toEqual([]);
    expect(store.getState().toast).toMatchObject({ tone: "error" });
    expect(store.getState().toast?.text).toContain("Not a Bingo");
  });
});

describe("GameStore with the full mock round", () => {
  it("joins, auto-daubs, claims Bingo through the async service and moves to the next round", async () => {
    const service = makeMockService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    expect(store.getState().balance).toBe(500);
    expect(store.getState().view).toBe("lobby");

    store.play(10);
    expect(store.getState().view).toBe("cartela");
    const free = firstFree(service);
    store.selectCartela(free);
    expect(store.getState().selectedCartelas).toEqual([free]);

    vi.advanceTimersByTime(1_000);
    let state = store.getState();
    expect(state.view).toBe("live");
    expect(state.activeCartela).toBe(free);
    expect(state.card).toEqual(generateCartela(free));
    // The mock service does not move real ETB; only server pushes do.
    expect(state.balance).toBe(500);

    let claimed = false;
    let expectedDerash = 0;
    for (let step = 0; step < 80 && !claimed; step += 1) {
      vi.advanceTimersByTime(100);
      await flush();
      state = store.getState();
      if (state.round.phase === "finished") {
        expect(state.round.winner).toMatchObject({ kind: "you", prize: expectedDerash, cartela: free });
        expect(state.toast).toMatchObject({ tone: "success" });
        expect(state.toast?.text).toContain("Bingo! You won");
        expect(state.toast?.text).toContain("ETB");
        expect(state.winnerDismissed).toBe(false);
        claimed = true;
        break;
      }
      expectedDerash = state.round.derash;
      const latest = state.round.called[state.round.called.length - 1];
      if (latest !== undefined) {
        for (let r = 0; r < 5; r += 1) {
          for (let c = 0; c < 5; c += 1) {
            if (state.card?.[r][c] === latest) expect(isCellDaubed(state.marked, r, c)).toBe(true);
          }
        }
      }
    }
    expect(claimed).toBe(true);

    store.dismissWinner();
    expect(store.getState().winnerDismissed).toBe(true);

    vi.advanceTimersByTime(200);
    state = store.getState();
    expect(state.round.phase).toBe("registration");
    expect(state.view).toBe("cartela");
    expect(state.card).toBeNull();
    expect(state.activeCartela).toBeNull();
    expect(state.selectedCartelas).toEqual([]);
    expect(state.winnerDismissed).toBe(false);
  });

  it("lets a spectator watch live rounds and ignores claims without a card", async () => {
    const service = makeMockService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    vi.advanceTimersByTime(1_000);

    store.play(10);
    expect(store.getState().view).toBe("live");
    expect(store.getState().card).toBeNull();
    expect(store.getState().activeCartela).toBeNull();
    expect(store.getState().round.playerCartelas).toEqual([]);

    await store.claimBingo();
    expect(store.getState().round.phase).toBe("live");
    expect(store.getState().toast).toBeNull();

    store.leaveGame();
    expect(store.getState().view).toBe("lobby");
    expect(store.getState().tab).toBe("game");
  });

  it("announces English ball calls and Bingo to spectators who are only watching", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBSPEC01",
      phase: "live",
      liveStartedAt: 1_000,
      playerCartelas: [],
      called: [],
    });
    expect(store.getState().view).toBe("live");
    expect(store.getState().card).toBeNull();

    service.emitState({ ...service.getState(), called: [7] });
    expect(announcerMocks.announceBall).toHaveBeenLastCalledWith(7, false);
    service.emitState({ ...service.getState(), called: [7, 24] });
    expect(announcerMocks.announceBall).toHaveBeenLastCalledWith(24, false);

    service.emitState({
      ...service.getState(),
      phase: "finished",
      finishedAt: 5_000,
      nextRoundAt: 9_000,
      winner: { kind: "other", name: "Abebe", cartela: 4, pattern: "Row 1", prize: 30 },
    });
    expect(announcerMocks.announceBingo).toHaveBeenLastCalledWith(false, false);
  });

  it("supports manual daubing when Automatic is off and re-syncs when turned back on", () => {
    const service = makeMockService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    store.play(10);
    store.selectCartela(firstFree(service));
    store.toggleAutomatic();
    expect(store.getState().automatic).toBe(false);

    vi.advanceTimersByTime(1_000);
    // Advance a few calls until at least one called number is on this card
    // (the cartela picked by firstFree is random).
    for (let step = 0; step < 20; step += 1) {
      const current = store.getState();
      const currentCard = current.card!;
      const calledNow = new Set(current.round.called);
      const hit = currentCard.some((row, r) =>
        row.some((value, c) => !(r === 2 && c === 2) && calledNow.has(value)),
      );
      if (hit) break;
      vi.advanceTimersByTime(100);
    }
    const state = store.getState();
    const card = state.card!;
    const called = new Set(state.round.called);
    expect(called.size).toBeGreaterThan(0);

    // Manual mode: the called number is not marked automatically.
    let calledCell: [number, number] | null = null;
    for (let r = 0; r < 5 && !calledCell; r += 1) {
      for (let c = 0; c < 5 && !calledCell; c += 1) {
        if (called.has(card[r][c]) && !(r === 2 && c === 2)) calledCell = [r, c];
      }
    }
    expect(calledCell).not.toBeNull();
    const [cr, cc] = calledCell!;
    expect(isCellDaubed(store.getState().marked, cr, cc)).toBe(false);

    store.tapCell(cr, cc);
    expect(isCellDaubed(store.getState().marked, cr, cc)).toBe(true);

    // Tapping an uncalled cell does nothing.
    let uncalledTapped = false;
    for (let r = 0; r < 5 && !uncalledTapped; r += 1) {
      for (let c = 0; c < 5 && !uncalledTapped; c += 1) {
        const value = card[r][c];
        if (!called.has(value) && !(r === 2 && c === 2)) {
          store.tapCell(r, c);
          expect(isCellDaubed(store.getState().marked, r, c)).toBe(false);
          uncalledTapped = true;
        }
      }
    }
    expect(uncalledTapped).toBe(true);

    // Turning Automatic back on re-syncs every called number.
    store.toggleAutomatic();
    expect(store.getState().automatic).toBe(true);
    const synced = store.getState();
    for (const n of called) {
      for (let r = 0; r < 5; r += 1) {
        for (let c = 0; c < 5; c += 1) {
          if (card[r][c] === n) expect(isCellDaubed(synced.marked, r, c)).toBe(true);
        }
      }
    }
  });

  it("forfeits the active cards when leaving a live round", () => {
    const service = makeMockService();
    store = new GameStore({ profile: PROFILE, balance: 500, service });
    store.play(10);
    store.selectCartela(firstFree(service));
    vi.advanceTimersByTime(1_000);
    expect(store.getState().view).toBe("live");
    expect(store.getState().card).not.toBeNull();

    store.leaveGame();
    const state = store.getState();
    expect(state.view).toBe("lobby");
    expect(state.card).toBeNull();
    expect(state.activeCartela).toBeNull();
    expect(service.getState().playerCartelas).toEqual([]);
  });

  it("blocks Play when the backend balance cannot cover the 10 ETB stake", () => {
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 5, service });
    store.play(10);
    const state = store.getState();
    expect(state.tab).toBe("wallet");
    expect(state.view).toBe("lobby");
    expect(state.toast?.tone).toBe("error");
    expect(state.toast?.text).toContain("ETB");
    expect(service.stakes).toHaveLength(0);
  });

  it("remembers settings across sessions without persisting balances", () => {
    store = new GameStore({ profile: PROFILE, balance: 320, service: makeMockService() });
    store.toggleMute();
    store.toggleAutomatic();
    expect(store.getState().muted).toBe(true);
    expect(store.getState().automatic).toBe(false);
    store.dispose();
    store = null;

    store = new GameStore({ profile: PROFILE, balance: 120, service: makeMockService() });
    expect(store.getState().muted).toBe(true);
    expect(store.getState().automatic).toBe(false);
    expect(store.getState().balance).toBe(120);
    expect(store.getState()).not.toHaveProperty("announcementLanguage");
  });
});

describe("GameStore backend account integration", () => {
  it("loads balance, ledger, history, payments and config from the account API", async () => {
    const { account } = makeAccount();
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service, account });
    expect(store.getState().balance).toBe(500);
    expect(store.getState().walletLoading).toBe(true);
    expect(store.getState().historyLoading).toBe(true);

    await flush();
    const state: GameStoreState = store.getState();
    expect(state.balance).toBe(777);
    expect(state.ledger).toEqual(LEDGER);
    expect(state.history).toEqual(HISTORY);
    expect(state.payments).toEqual(PAYMENTS);
    expect(state.config).toEqual(CONFIG);
    expect(state.walletLoading).toBe(false);
    expect(state.historyLoading).toBe(false);
    expect(account.me).toHaveBeenCalledTimes(1);
  });

  it("opens the Telegram bot for deposits and refreshes the wallet on demand", async () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    const { account, setServerBalance } = makeAccount();
    store = new GameStore({ profile: PROFILE, balance: 0, service: new FakeGameService(), account });
    await flush();

    setServerBalance(950);
    await store.refreshWallet();
    expect(store.getState().balance).toBe(950);

    store.openDeposit();
    expect(open).toHaveBeenCalledWith("https://t.me/bingo_bot", "_blank", "noopener,noreferrer");
  });

  it("tracks the Play and Main wallet split from login, account refresh and a Play-first buy-in", async () => {
    const { account, setServerWallet } = makeAccount();
    const service = new FakeGameService();
    store = new GameStore({
      profile: PROFILE,
      balance: 80,
      playBalance: 50,
      mainBalance: 30,
      service,
      account,
    });
    expect(store.getState().balance).toBe(80);
    expect(store.getState().playBalance).toBe(50);
    expect(store.getState().mainBalance).toBe(30);

    await flush();
    // The account snapshot replaces all three values.
    setServerWallet({ balance: 90, playBalance: 90, mainBalance: 0 });
    await store.refreshWallet();
    expect(store.getState()).toMatchObject({ balance: 90, playBalance: 90, mainBalance: 0 });

    // Winning credits only the Main Wallet.
    service.emitWallet({ balance: 110, playBalance: 90, mainBalance: 20 });
    expect(store.getState()).toMatchObject({ balance: 110, playBalance: 90, mainBalance: 20 });

    // A 10 ETB entry is covered by the total balance across both wallets.
    store.play(10);
    expect(store.getState().view).toBe("cartela");
  });

  it("submits claims asynchronously, uses server reasons on failure and refreshes data after a round", async () => {
    const { account } = makeAccount();
    const service = new FakeGameService();
    store = new GameStore({ profile: PROFILE, balance: 500, service, account });
    await flush();
    const card = generateCartela(38);
    const row = card[0];
    // Failure ack on the automatic claim -> error toast, round untouched.
    service.claimResult = { ok: false, reason: "This round has already finished." };
    service.emitState({
      ...blankRound(),
      roundNo: 1,
      gameId: "BBCLAIM1",
      phase: "live",
      liveStartedAt: 1_000,
      called: [...row],
      playerCartelas: [38],
      derash: 30,
    });
    expect(findWinningPatterns(marksFromCalled(card, row)).length).toBeGreaterThan(0);
    await flush();
    expect(service.claims).toEqual([{ pattern: "Row 1", cartela: 38 }]);
    expect(store.getState().toast).toMatchObject({ tone: "error", text: "This round has already finished." });

    // Manual retry after a failure -> success toast with prize/pattern in ETB.
    service.claimResult = { ok: true, prize: 30, pattern: "Row 1" };
    await store.claimBingo();
    expect(service.claims).toHaveLength(2);
    expect(store.getState().toast?.tone).toBe("success");
    expect(store.getState().toast?.text).toContain("30");
    expect(store.getState().toast?.text).toContain("ETB");

    // A live -> finished snapshot triggers silent wallet + history refresh.
    vi.mocked(account.history).mockClear();
    vi.mocked(account.me).mockClear();
    service.emitState({
      ...service.getState(),
      phase: "finished",
      finishedAt: 9_000,
      nextRoundAt: 17_000,
      winner: { kind: "you", name: "Tester", cartela: 38, pattern: "Row 1", prize: 30 },
    });
    await flush();
    expect(account.history).toHaveBeenCalled();
    expect(account.me).toHaveBeenCalled();
  });

  it("refreshes wallet and history when their tabs are opened", async () => {
    const { account } = makeAccount();
    store = new GameStore({ profile: PROFILE, balance: 0, service: new FakeGameService(), account });
    await flush();
    vi.mocked(account.me).mockClear();
    vi.mocked(account.history).mockClear();

    store.setTab("wallet");
    await flush();
    expect(account.me).toHaveBeenCalled();

    store.setTab("history");
    await flush();
    expect(account.history).toHaveBeenCalled();
  });
});
