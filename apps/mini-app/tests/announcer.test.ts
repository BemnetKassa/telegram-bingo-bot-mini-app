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

async function flushMicrotasks(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

async function loadAnnouncer() {
  vi.resetModules();
  return import("../src/utils/announcer");
}

beforeEach(() => {
  MockAudio.reset();
  spoken = [];
  cancelCalls = 0;
  voices = [];
  vi.stubGlobal("window", {
    Audio: MockAudio,
    speechSynthesis,
    SpeechSynthesisUtterance: MockUtterance,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function playedClip(name: string): MockAudio | undefined {
  return MockAudio.instances.find((clip) => clip.src.includes(`/sounds/am/${name}.mp3`));
}

describe("Amharic ball announcer", () => {
  it("ships a bundled audio clip for every ball, bingo and win call", () => {
    const dir = fileURLToPath(new URL("../public/sounds/am/", import.meta.url));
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
  });

  it("builds Amharic ball call text for fallback speech", async () => {
    const { amharicBallText } = await loadAnnouncer();
    expect(amharicBallText(1)).toBe("ቢ፣ አንድ");
    expect(amharicBallText(12)).toBe("ቢ፣ አስራ ሁለት");
    expect(amharicBallText(17)).toBe("አይ፣ አስራ ሰባት");
    expect(amharicBallText(45)).toBe("ኤን፣ አርባ አምስት");
    expect(amharicBallText(75)).toBe("ኦ፣ ሰባ አምስት");
  });

  it("plays the bundled Amharic clip by default without needing a device voice", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBall(45, false);

    const clip = playedClip("ball-45");
    expect(clip).toBeTruthy();
    expect(clip?.playCalls).toBe(1);
    expect(spoken).toHaveLength(0);
  });

  it("stays silent when muted", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBall(45, true);
    announcer.announceBingo(true, "am", true);
    expect(MockAudio.instances).toHaveLength(0);
    expect(spoken).toHaveLength(0);
  });

  it("uses English SpeechSynthesis when English is selected", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBall(45, false, "en");

    expect(playedClip("ball-45")).toBeUndefined();
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({ text: "N, 45", lang: "en-US" });
  });

  it("falls back to Amharic device TTS when the bundled clip cannot play", async () => {
    MockAudio.playResult = () => Promise.reject(new Error("playback blocked"));
    voices = [{ lang: "am-ET", name: "Amharic" }];
    const announcer = await loadAnnouncer();
    announcer.announceBall(12, false, "am");
    await flushMicrotasks();

    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({
      text: "ቢ፣ አስራ ሁለት",
      lang: "am-ET",
      voice: { lang: "am-ET" },
    });
  });

  it("falls back to English TTS when no Amharic voice or clip is available", async () => {
    MockAudio.playResult = () => Promise.reject(new Error("playback blocked"));
    voices = [{ lang: "en-US", name: "English" }];
    const announcer = await loadAnnouncer();
    announcer.announceBall(45, false, "am");
    await flushMicrotasks();

    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({ text: "N, 45", lang: "en-US" });
  });

  it("plays the winner Bingo clip when the player wins", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBingo(false, "am", true);
    expect(playedClip("win")?.playCalls).toBe(1);

    announcer.announceBingo(false, "am", false);
    expect(playedClip("bingo")?.playCalls).toBe(1);
    // The previous winner clip is stopped before the new callout starts.
    expect(playedClip("win")?.pauseCalls).toBeGreaterThan(0);
  });

  it("stops the active clip and cancels speech", async () => {
    const announcer = await loadAnnouncer();
    announcer.announceBall(8, false, "am");
    const clip = playedClip("ball-8");
    expect(clip?.playCalls).toBe(1);

    const cancelsBefore = cancelCalls;
    announcer.stopAnnouncements();
    expect(clip?.pauseCalls).toBe(1);
    expect(cancelCalls).toBe(cancelsBefore + 1);
  });
});
