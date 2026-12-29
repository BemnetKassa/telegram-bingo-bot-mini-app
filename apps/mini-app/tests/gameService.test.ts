import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockGameService, type MockGameOptions } from "../src/services/gameService";
import {
  CARTELA_COUNT,
  MAX_CARTELAS_PER_PLAYER,
  findWinningPatterns,
  generateCartela,
  marksFromCalled,
} from "../src/utils/bingo";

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

function freeCartelas(service: MockGameService, count: number): number[] {
  const { botCartelas } = service.getState();
  const free: number[] = [];
  for (let n = 1; n <= CARTELA_COUNT && free.length < count; n += 1) {
    if (!botCartelas[n]) free.push(n);
  }
  if (free.length < count) throw new Error("Not enough free cartelas");
  return free;
}

function firstFreeCartela(service: MockGameService): number {
  return freeCartelas(service, 1)[0];
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MockGameService lifecycle", () => {
  it("starts in registration on the 10 ETB table with bots already holding cartelas", () => {
    const service = makeService();
    const state = service.getState();
    expect(state.phase).toBe("registration");
    expect(state.stake).toBe(10);
    expect(state.gameId).toMatch(/^BB[A-Z0-9]{6}$/);
    expect(Object.keys(state.botCartelas).length).toBeGreaterThanOrEqual(12);
    expect([...Object.keys(state.botCartelas).map(Number)].every((n) => n >= 1 && n <= CARTELA_COUNT)).toBe(true);
    expect(state.called).toEqual([]);
    expect(state.playerCartelas).toEqual([]);
    expect(state.nextRoundAt).toBeNull();
    // Only the 10 ETB stake is accepted.
    (service.setStake as (stake: number) => void)(20);
    expect(service.getState().stake).toBe(10);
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

    // Advance until the bots end the round on a line, the result pause
    // elapses and the next registration window opens.
    for (let i = 0; i < 1_000; i += 1) {
      if (service.getState().phase === "registration" && service.getState().roundNo >= 2) break;
      vi.advanceTimersByTime(1_000);
    }
    expect(service.getState().phase).toBe("registration");
    expect(service.getState().roundNo).toBeGreaterThanOrEqual(2);
    service.dispose();
  });

  it("selects free cartelas, enforces the three-cartela limit, rejects taken ones and clears the selection", () => {
    const service = makeService();
    const [first, second, third, fourth] = freeCartelas(service, 4);
    const taken = Number(Object.keys(service.getState().botCartelas)[0]);

    service.selectCartela(taken);
    expect(service.getState().playerCartelas).toEqual([]);

    service.selectCartela(first);
    expect(service.getState().playerCartelas).toEqual([first]);

    service.selectCartela(second);
    service.selectCartela(third);
    expect(service.getState().playerCartelas).toEqual([first, second, third]);
    expect(service.getState().playerCartelas).toHaveLength(MAX_CARTELAS_PER_PLAYER);

    // A fourth cartela is ignored while three are already held.
    service.selectCartela(fourth);
    expect(service.getState().playerCartelas).toEqual([first, second, third]);

    // Selecting an owned cartela toggles it off, freeing a slot.
    service.selectCartela(first);
    expect(service.getState().playerCartelas).toEqual([second, third]);
    service.selectCartela(fourth);
    expect(service.getState().playerCartelas).toEqual([second, third, fourth]);

    service.selectCartela(null);
    expect(service.getState().playerCartelas).toEqual([]);
    service.dispose();
  });

  it("adds the player's cartelas to the live round and calculates the Derash prize pool", () => {
    const service = makeService();
    const [first, second] = freeCartelas(service, 2);
    service.selectCartela(first);
    service.selectCartela(second);

    vi.advanceTimersByTime(1_000);
    const live = service.getState();
    expect(live.phase).toBe("live");
    expect(live.players.filter((p) => p.isYou).map((p) => p.cartela)).toEqual([first, second]);
    // 20% app fee (2 ETB per 10 ETB stake) leaves 8 ETB per cartela in the Derash.
    expect(live.derash).toBe(live.players.length * 8);

    // No more joining once the round is live.
    service.selectCartela(1);
    expect(service.getState().playerCartelas).toEqual([first, second]);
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
    expect(after.playerCartelas).toEqual([free]);
    service.dispose();
  });

  it("lets the player claim a line before bots complete a line", async () => {
    // Hold bot claim timers long enough that the player's immediate claim wins.
    const service = makeService({ botFinishedMs: 10_000 });
    const free = firstFreeCartela(service);
    service.selectCartela(free);
    vi.advanceTimersByTime(1_000);
    expect(service.getState().phase).toBe("live");

    const card = generateCartela(free);
    expect((await service.claimBingo("Row 1", free)).ok).toBe(false);

    let claim: Awaited<ReturnType<MockGameService["claimBingo"]>> | null = null;
    for (let step = 0; step < 80 && service.getState().phase === "live"; step += 1) {
      const live = service.getState();
      const patterns = findWinningPatterns(marksFromCalled(card, live.called));
      if (patterns.length > 0 && !claim) {
        claim = await service.claimBingo(patterns[0].label, free);
        break;
      }
      vi.advanceTimersByTime(100);
    }

    expect(claim?.ok).toBe(true);
    const finished = service.getState();
    expect(finished.phase).toBe("finished");
    expect(finished.winner?.kind).toBe("you");
    expect(finished.winner?.cartela).toBe(free);
    expect(finished.winner?.pattern).toMatch(/^(Row \d|Column [BINGO]|Diagonal [↘↙])$/);
    expect(finished.winner?.prize).toBe(finished.derash);
    expect(finished.nextRoundAt).toBe((finished.finishedAt as number) + 200);

    // After the result pause, a fresh registration round opens.
    vi.advanceTimersByTime(200);
    const next = service.getState();
    expect(next.phase).toBe("registration");
    expect(next.roundNo).toBe(2);
    expect(next.playerCartelas).toEqual([]);
    expect(next.called).toEqual([]);
    service.dispose();
  });

  it("ends the round when a bot completes a line", () => {
    const service = makeService({ rng: () => 0.13 });
    vi.advanceTimersByTime(1_000);
    vi.advanceTimersByTime(200_000);
    vi.advanceTimersByTime(0);
    expect(service.getState().phase === "finished" || service.getState().roundNo > 1).toBe(true);
    const winner = service.getState().winner;
    if (service.getState().phase === "finished") {
      expect(winner).not.toBeNull();
      expect(winner?.pattern).toMatch(/^(Row \d|Column [BINGO]|Diagonal [↘↙])$/);
    }
    service.dispose();
  });

  it("leaveRound forfeits the player's cartelas while the round stays live", async () => {
    const service = makeService();
    const free = firstFreeCartela(service);
    service.selectCartela(free);
    vi.advanceTimersByTime(1_000);
    expect(service.getState().playerCartelas).toEqual([free]);

    service.leaveRound();
    expect(service.getState().phase).toBe("live");
    expect(service.getState().playerCartelas).toEqual([]);
    expect(await service.claimBingo("Row 1", free)).toMatchObject({ ok: false });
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
