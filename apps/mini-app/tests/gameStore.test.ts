import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameStore, type ProfileInfo } from "../src/store/gameStore";
import { MockGameService } from "../src/services/gameService";
import { CARTELA_COUNT, findWinningPatterns, isCellDaubed } from "../src/utils/bingo";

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

function makeService(): MockGameService {
  return new MockGameService({
    registrationMs: 1_000,
    callMinMs: 100,
    callMaxMs: 100,
    finishedMs: 200,
    botFinishedMs: 50,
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

let store: GameStore | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", new MemoryStorage());
});

afterEach(() => {
  store?.dispose();
  store = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GameStore", () => {
  it("plays a full round: join, auto-daub, claim Bingo and update wallets/history", () => {
    const service = makeService();
    store = new GameStore({ profile: PROFILE, mainWallet: 250, service });
    const initialPlayWallet = store.getState().playWallet;
    expect(initialPlayWallet).toBe(500);
    expect(store.getState().view).toBe("lobby");

    // Lobby -> Cartela selection with Play 10.
    store.play(10);
    expect(store.getState().view).toBe("cartela");
    expect(store.getState().stake).toBe(10);

    const free = firstFree(service);
    store.selectCartela(free);
    expect(store.getState().selectedCartela).toBe(free);
    expect(service.getState().playerCartela).toBe(free);

    // Countdown ends -> round live, stake is charged and a history entry opens.
    vi.advanceTimersByTime(1_000);
    const liveState = store.getState();
    expect(liveState.view).toBe("live");
    expect(liveState.playWallet).toBe(initialPlayWallet - 10);
    expect(liveState.card).not.toBeNull();
    expect(liveState.history[0]).toMatchObject({ status: "playing", gameId: liveState.round.gameId });
    expect(liveState.walletTx[0]).toMatchObject({ kind: "stake", amount: -10 });

    // Calls auto-daub on the card when Automatic is on.
    let won = false;
    for (let step = 0; step < 80 && !won; step += 1) {
      vi.advanceTimersByTime(100);
      const state = store.getState();
      if (state.round.phase !== "live" || !state.card) break;
      const latest = state.round.called[state.round.called.length - 1];
      // Find the latest call on the card and confirm it is marked automatically.
      for (let r = 0; r < 5; r += 1) {
        for (let c = 0; c < 5; c += 1) {
          if (state.card[r][c] === latest) {
            expect(isCellDaubed(state.marked, r, c)).toBe(true);
          }
        }
      }
      if (findWinningPatterns(state.marked).length > 0) {
        const derash = state.round.derash;
        const beforeWin = state.playWallet;
        store.claimBingo();
        const after = store.getState();
        expect(after.round.phase).toBe("finished");
        expect(after.playWallet).toBe(beforeWin + derash);
        expect(after.history[0]).toMatchObject({ status: "won", prize: derash });
        expect(after.walletTx[0]).toMatchObject({ kind: "win", amount: derash });
        won = true;
      }
    }
    expect(won).toBe(true);

    // Next registration window opens; the app returns to cartela selection.
    vi.advanceTimersByTime(200);
    const next = store.getState();
    expect(next.round.phase).toBe("registration");
    expect(next.view).toBe("cartela");
    expect(next.selectedCartela).toBeNull();
    expect(next.card).toBeNull();
  });

  it("lets a player who joins mid-round watch only and blocks claiming", () => {
    const service = makeService();
    store = new GameStore({ profile: PROFILE, mainWallet: 0, service });
    vi.advanceTimersByTime(1_000);

    store.play(10);
    expect(store.getState().view).toBe("live");
    expect(store.getState().card).toBeNull();
    expect(store.getState().round.playerCartela).toBeNull();
    expect(store.getState().playWallet).toBe(500);

    // A spectator has no card, so claiming is a harmless no-op.
    const before = store.getState();
    store.claimBingo();
    expect(store.getState().round.phase).toBe("live");
    expect(store.getState().playWallet).toBe(before.playWallet);
    expect(store.getState().history).toHaveLength(0);

    store.leaveGame();
    expect(store.getState().view).toBe("lobby");
    expect(store.getState().tab).toBe("game");
  });

  it("supports manual marking when Automatic is off and only marks called numbers", () => {
    const service = makeService();
    store = new GameStore({ profile: PROFILE, mainWallet: 0, service });
    store.play(10);
    store.selectCartela(firstFree(service));
    vi.advanceTimersByTime(1_000);
    vi.advanceTimersByTime(100);

    store.toggleAutomatic();
    expect(store.getState().automatic).toBe(false);
    const state = store.getState();
    const card = state.card!;
    const called = new Set(state.round.called);

    // Find a called cell that is not marked after turning Automatic off, and tap it.
    let tapped = false;
    for (let r = 0; r < 5 && !tapped; r += 1) {
      for (let c = 0; c < 5 && !tapped; c += 1) {
        if (called.has(card[r][c]) && !isCellDaubed(state.marked, r, c)) {
          store.tapCell(r, c);
          expect(isCellDaubed(store.getState().marked, r, c)).toBe(true);
          tapped = true;
        }
      }
    }

    // Tapping an uncalled cell does nothing.
    let uncalledTapped = false;
    for (let r = 0; r < 5 && !uncalledTapped; r += 1) {
      for (let c = 0; c < 5 && !uncalledTapped; c += 1) {
        const value = card[r][c];
        if (!called.has(value)) {
          store.tapCell(r, c);
          expect(isCellDaubed(store.getState().marked, r, c)).toBe(false);
          uncalledTapped = true;
        }
      }
    }
    expect(uncalledTapped).toBe(true);

    // Turning Automatic back on re-syncs all called numbers.
    store.toggleAutomatic();
    expect(store.getState().automatic).toBe(true);
    for (const n of called) {
      for (let r = 0; r < 5; r += 1) {
        for (let c = 0; c < 5; c += 1) {
          if (card[r][c] === n) expect(isCellDaubed(store.getState().marked, r, c)).toBe(true);
        }
      }
    }
  });

  it("blocks Play when the Play Wallet cannot cover the stake and offers a demo top-up", () => {
    localStorage.setItem("bingo433:play-wallet:v1", "5");
    store = new GameStore({ profile: PROFILE, mainWallet: 0, service: makeService() });
    expect(store.getState().playWallet).toBe(5);

    store.play(10);
    expect(store.getState().tab).toBe("wallet");
    expect(store.getState().view).toBe("lobby");
    expect(store.getState().toast?.tone).toBe("error");

    store.addDemoBonus();
    expect(store.getState().playWallet).toBe(505);
    expect(store.getState().walletTx[0]).toMatchObject({ kind: "bonus", amount: 500 });
  });

  it("forfeits an active card when leaving a live round and records it as lost", () => {
    const service = makeService();
    store = new GameStore({ profile: PROFILE, mainWallet: 0, service });
    store.play(10);
    store.selectCartela(firstFree(service));
    vi.advanceTimersByTime(1_000);
    expect(store.getState().view).toBe("live");

    store.leaveGame();
    const state = store.getState();
    expect(state.view).toBe("lobby");
    expect(service.getState().playerCartela).toBeNull();
    expect(state.history[0]).toMatchObject({ status: "lost", winnerName: "Left the round" });
  });

  it("remembers settings and persists the Play Wallet across sessions", () => {
    const service = makeService();
    store = new GameStore({ profile: PROFILE, mainWallet: 0, service });
    store.toggleMute();
    store.toggleAutomatic();
    expect(store.getState().muted).toBe(true);
    expect(store.getState().automatic).toBe(false);
    store.dispose();
    store = null;

    const restored = new GameStore({ profile: PROFILE, mainWallet: 0, service: makeService() });
    store = restored;
    expect(restored.getState().muted).toBe(true);
    expect(restored.getState().automatic).toBe(false);
    expect(restored.getState().playWallet).toBe(500);
  });
});
