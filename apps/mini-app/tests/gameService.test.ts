import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockGameService, type MockGameOptions } from "../src/services/gameService";
import { CARTELA_COUNT, findWinningPatterns, generateCartela, marksFromCalled } from "../src/utils/bingo";

function makeService(overrides: Partial<MockGameOptions> = {}): MockGameService {
  return new MockGameService({
    registrationMs: 1_000,
    callMinMs: 100,
    callMaxMs: 100,
    finishedMs: 200,
    botFinishedMs: 50,
    rng: () => 0.42,
    ...overrides,
  });
}

function firstFreeCartela(service: MockGameService): number {
  const { botCartelas } = service.getState();
  for (let n = 1; n <= CARTELA_COUNT; n += 1) {
    if (!botCartelas[n]) return n;
  }
  throw new Error("No free cartela");
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MockGameService lifecycle", () => {
  it("starts in registration with bots already holding cartelas", () => {
    const service = makeService();
    const state = service.getState();
    expect(state.phase).toBe("registration");
    expect(state.gameId).toMatch(/^BB[A-Z0-9]{6}$/);
    expect(Object.keys(state.botCartelas).length).toBeGreaterThanOrEqual(12);
    expect(state.called).toEqual([]);
    expect(state.playerCartela).toBeNull();
    service.dispose();
  });

  it("moves registration -> live -> finished -> next registration", () => {
    const service = makeService();
    vi.advanceTimersByTime(1_000);
    expect(service.getState().phase).toBe("live");
    expect(service.getState().liveStartedAt).not.toBeNull();
    expect(service.getState().players).toHaveLength(Object.keys(service.getState().botCartelas).length);

    // Calls arrive one by one on the configured cadence.
    vi.advanceTimersByTime(100);
    expect(service.getState().called).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(service.getState().called).toHaveLength(3);

    // Advance until the bots end the round, the result pause elapses and the
    // next registration window opens.
    for (let i = 0; i < 1_000; i += 1) {
      if (service.getState().phase === "registration" && service.getState().roundNo >= 2) break;
      vi.advanceTimersByTime(1_000);
    }
    expect(service.getState().phase).toBe("registration");
    expect(service.getState().roundNo).toBeGreaterThanOrEqual(2);
    service.dispose();
  });

  it("selects free cartelas, rejects taken ones and clears the selection", () => {
    const service = makeService();
    const free = firstFreeCartela(service);
    const taken = Number(Object.keys(service.getState().botCartelas)[0]);

    service.selectCartela(taken);
    expect(service.getState().playerCartela).toBeNull();

    service.selectCartela(free);
    expect(service.getState().playerCartela).toBe(free);

    service.selectCartela(free);
    // Selecting the same cartela again is a no-op at the service level.
    expect(service.getState().playerCartela).toBe(free);

    service.selectCartela(null);
    expect(service.getState().playerCartela).toBeNull();
    service.dispose();
  });

  it("adds the player to the live round and calculates the Derash prize pool", () => {
    const service = makeService();
    const free = firstFreeCartela(service);
    service.setStake(20);
    service.selectCartela(free);
    expect(service.getState().stake).toBe(20);

    vi.advanceTimersByTime(1_000);
    const live = service.getState();
    expect(live.phase).toBe("live");
    expect(live.players.some((p) => p.isYou && p.cartela === free)).toBe(true);
    expect(live.derash).toBe(live.players.length * 20);

    // No more joining once the round is live.
    service.selectCartela(1);
    expect(service.getState().playerCartela).toBe(free);
    service.dispose();
  });

  it("refreshTaken marks a few more cartelas as taken without touching yours", () => {
    const service = makeService();
    const free = firstFreeCartela(service);
    service.selectCartela(free);
    const before = Object.keys(service.getState().botCartelas).length;

    service.refreshTaken();
    const after = service.getState();
    expect(Object.keys(after.botCartelas).length).toBeGreaterThan(before);
    expect(after.botCartelas[free]).toBeUndefined();
    expect(after.playerCartela).toBe(free);
    service.dispose();
  });

  it("lets the player claim a line before bots complete a full house", async () => {
    const service = makeService();
    const free = firstFreeCartela(service);
    service.setStake(10);
    service.selectCartela(free);
    vi.advanceTimersByTime(1_000);
    expect(service.getState().phase).toBe("live");

    const card = generateCartela(free);
    expect((await service.claimBingo("Row 1")).ok).toBe(false);

    let claim: Awaited<ReturnType<MockGameService["claimBingo"]>> | null = null;
    for (let step = 0; step < 80 && service.getState().phase === "live"; step += 1) {
      const live = service.getState();
      const patterns = findWinningPatterns(marksFromCalled(card, live.called));
      if (patterns.length > 0 && !claim) {
        claim = await service.claimBingo(patterns[0].label);
        break;
      }
      vi.advanceTimersByTime(100);
    }

    expect(claim?.ok).toBe(true);
    const finished = service.getState();
    expect(finished.phase).toBe("finished");
    expect(finished.winner?.kind).toBe("you");
    expect(finished.winner?.prize).toBe(finished.derash);

    // After the result pause, a fresh registration round opens.
    vi.advanceTimersByTime(200);
    const next = service.getState();
    expect(next.phase).toBe("registration");
    expect(next.roundNo).toBe(2);
    expect(next.playerCartela).toBeNull();
    expect(next.called).toEqual([]);
    service.dispose();
  });

  it("ends the round when a bot gets a full house or all 75 balls are called", () => {
    const service = makeService({ rng: () => 0.13 });
    vi.advanceTimersByTime(1_000);
    vi.advanceTimersByTime(200_000);
    // By now at least one round has finished with a bot full house.
    vi.advanceTimersByTime(0);
    expect(service.getState().phase === "finished" || service.getState().roundNo > 1).toBe(true);
    service.dispose();
  });

  it("leaveRound forfeits the player's cartela while the round stays live", async () => {
    const service = makeService();
    const free = firstFreeCartela(service);
    service.selectCartela(free);
    vi.advanceTimersByTime(1_000);
    expect(service.getState().playerCartela).toBe(free);

    service.leaveRound();
    expect(service.getState().phase).toBe("live");
    expect(service.getState().playerCartela).toBeNull();
    expect(await service.claimBingo("Row 1")).toMatchObject({ ok: false });
    service.dispose();
  });

  it("notifies subscribers on changes and stops after dispose", () => {
    const service = makeService();
    const seen: string[] = [];
    const unsubscribe = service.subscribe((state) => seen.push(state.phase));
    service.sync();
    expect(seen).toEqual(["registration"]);
    unsubscribe();
    service.sync();
    expect(seen).toEqual(["registration"]);

    const seenAfter = vi.fn();
    service.subscribe(seenAfter);
    service.dispose();
    vi.advanceTimersByTime(5_000);
    expect(seenAfter).not.toHaveBeenCalled();
  });
});
