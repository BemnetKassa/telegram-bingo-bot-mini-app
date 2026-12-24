import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class MockAudio {
  static instances: MockAudio[] = [];
  static playResult: (() => Promise<void>) | null = null;

  static reset(): void {
    MockAudio.instances = [];
    MockAudio.playResult = null;
  }

  src: string;
  preload = "";
  volume = 1;
  currentTime = 0;
  onerror: (() => void) | null = null;
  playCalls = 0;
  pauseCalls = 0;

  constructor(src?: string) {
    this.src = src ?? "";
    MockAudio.instances.push(this);
  }

  play(): Promise<void> {
    this.playCalls += 1;
    return MockAudio.playResult ? MockAudio.playResult() : Promise.resolve();
  }

  pause(): void {
    this.pauseCalls += 1;
  }
}

interface SpokenUtterance {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  volume: number;
  voice?: { lang: string; name?: string };
}

class MockUtterance implements SpokenUtterance {
  text: string;
  lang = "";
  rate = 1;
  pitch = 1;
  volume = 1;
  voice?: { lang: string; name?: string };
  constructor(text: string) {
    this.text = text;
  }
}

let spoken: SpokenUtterance[] = [];
let cancelCalls = 0;
let voices: Array<{ lang: string; name?: string }> = [];
const speechSynthesis = {
  cancel: () => {
    cancelCalls += 1;
  },
  speak: (utterance: SpokenUtterance) => {
    spoken.push(utterance);
  },
  getVoices: () => voices,
};

class MockParam {
  value = 0;
  setValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
}

class MockNode {
  connect(target?: unknown): unknown {
    return target ?? this;
  }
  disconnect = vi.fn();
}

class MockSource extends MockNode {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
}

class MockOscillator extends MockNode {
  type = "sine";
  frequency = new MockParam();
  start = vi.fn();
  stop = vi.fn();
}

class MockGain extends MockNode {
  gain = new MockParam();
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  static decodeShouldFail = false;

  static reset(): void {
    MockAudioContext.instances = [];
    MockAudioContext.decodeShouldFail = false;
  }

  state: "suspended" | "running" = "suspended";
  currentTime = 0;
  destination = new MockNode();
  sources: MockSource[] = [];
  resume = vi.fn(async () => {
    this.state = "running";
  });
  decodeAudioData = vi.fn(async () => {
    if (MockAudioContext.decodeShouldFail) throw new Error("decode failed");
    return {};
  });
  createOscillator = vi.fn(() => new MockOscillator());
  createGain = vi.fn(() => new MockGain());
  createBufferSource = vi.fn(() => {
    const source = new MockSource();
    this.sources.push(source);
    return source;
  });

  constructor() {
    MockAudioContext.instances.push(this);
  }
}

const fetchMock = vi.fn(async (url: string) => ({
  ok: true,
  status: 200,
  url,
  arrayBuffer: async () => new ArrayBuffer(16),
}));

async function flush(times = 12): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

async function loadAnnouncer() {
  vi.resetModules();
  return import("../src/utils/announcer");
}

function stubBrowser(opts: { withAudioContext?: boolean; withAudioElement?: boolean } = {}) {
  const win: Record<string, unknown> = {
    speechSynthesis,
    SpeechSynthesisUtterance: MockUtterance,
  };
  if (opts.withAudioContext !== false) win.AudioContext = MockAudioContext;
  if (opts.withAudioElement !== false) win.Audio = MockAudio;
  vi.stubGlobal("window", win);
}

beforeEach(() => {
  MockAudio.reset();
  MockAudioContext.reset();
  fetchMock.mockClear();
  spoken = [];
  cancelCalls = 0;
  voices = [{ lang: "en-US", name: "English" }];
  vi.stubGlobal("fetch", fetchMock);
  stubBrowser();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function playedClip(name: string): MockAudio | undefined {
  return MockAudio.instances.find((clip) => clip.src.includes(`/sounds/en/${name}.mp3`));
}

function fetched(name: string): boolean {
  return fetchMock.mock.calls.some(([url]) => String(url).includes(`/sounds/en/${name}.mp3`));
}

describe("English ball announcer", () => {
  it("ships a bundled English audio clip for every ball, bingo and win call", () => {
    const dir = fileURLToPath(new URL("../public/sounds/en/", import.meta.url));
    for (let n = 1; n <= 75; n += 1) {
      const file = `${dir}ball-${n}.mp3`;
      expect(existsSync(file), `missing ball-${n}.mp3`).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(500);
    }
    for (const name of ["bingo.mp3", "win.mp3"]) {
      const file = `${dir}${name}`;
      expect(existsSync(file), `missing ${name}`).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(500);
    }
    const amharic = fileURLToPath(new URL("../public/sounds/am", import.meta.url));
    expect(existsSync(amharic)).toBe(false);
  });

  it("points English sound names at the bundled clip directory", async () => {
    const announcer = await loadAnnouncer();
    expect(announcer.englishSoundUrl("ball-45")).toBe("/sounds/en/ball-45.mp3");
    expect(announcer.englishSoundUrl("bingo")).toBe("/sounds/en/bingo.mp3");
    expect(announcer.englishSoundUrl("win")).toBe("/sounds/en/win.mp3");
  });

  it("unlocks audio on a gesture and plays the bundled English clip through Web Audio", async () => {
    const announcer = await loadAnnouncer();
    announcer.primeAudio();
    const ctx = MockAudioContext.instances[0];
    expect(ctx).toBeTruthy();
    await flush();
    expect(ctx.state).toBe("running");

    announcer.announceBall(45, false);
    await flush();

    expect(fetched("ball-45")).toBe(true);
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0].start).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(0);
    expect(playedClip("ball-45")).toBeUndefined();
  });

  it("stays silent when muted", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBall(45, true);
    announcer.announceBingo(true, true);
    await flush();

    expect(MockAudioContext.instances).toHaveLength(0);
    expect(MockAudio.instances).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(spoken).toHaveLength(0);
  });

  it("uses the HTMLAudio fallback when Web Audio is unavailable", async () => {
    stubBrowser({ withAudioContext: false });
    const announcer = await loadAnnouncer();
    announcer.announceBall(45, false);
    await flush();

    const clip = playedClip("ball-45");
    expect(clip?.playCalls).toBe(1);
    expect(spoken).toHaveLength(0);
  });

  it("falls back to English SpeechSynthesis when clips cannot play", async () => {
    stubBrowser({ withAudioContext: false });
    MockAudio.playResult = () => Promise.reject(new Error("playback blocked"));
    const announcer = await loadAnnouncer();
    announcer.announceBall(57, false);
    await flush();

    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({ text: "G, 57", lang: "en-US", voice: { lang: "en-US" } });
  });

  it("falls back from a failed Web Audio decode to HTMLAudio and then speech", async () => {
    MockAudioContext.decodeShouldFail = true;
    MockAudio.playResult = () => Promise.reject(new Error("playback blocked"));
    const announcer = await loadAnnouncer();
    announcer.announceBall(12, false);
    await flush();

    expect(fetched("ball-12")).toBe(true);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({ text: "B, 12", lang: "en-US" });
  });

  it("plays the winner Bingo clip when the player wins and the regular clip otherwise", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBingo(false, true);
    await flush();
    expect(fetched("win")).toBe(true);
    expect(fetched("bingo")).toBe(false);

    const first = MockAudioContext.instances[0].sources[0];
    announcer.announceBingo(false, false);
    await flush();
    expect(fetched("bingo")).toBe(true);
    // The previous winner clip is stopped before the new callout starts.
    expect(first.stop).toHaveBeenCalled();
  });

  it("stops the active clip and cancels speech", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBall(8, false);
    await flush();
    const source = MockAudioContext.instances[0].sources[0];
    expect(source.start).toHaveBeenCalledTimes(1);

    const cancelsBefore = cancelCalls;
    announcer.stopAnnouncements();
    expect(source.stop).toHaveBeenCalledTimes(1);
    expect(cancelCalls).toBe(cancelsBefore + 1);
  });
});
