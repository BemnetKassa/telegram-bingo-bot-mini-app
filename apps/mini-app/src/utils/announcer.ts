import { letterFor } from "./bingo";

/**
 * English ball announcements: a short Web Audio chime plus a bundled English
 * voice clip ("N, 45"). Clips are decoded once and played through a Web Audio
 * context that is unlocked by the first user gesture, which works on mobile
 * Telegram WebViews as well as desktop browsers. HTMLAudio and SpeechSynthesis
 * are fallbacks when Web Audio is unavailable.
 */

let audioCtx: AudioContext | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let activeClip: HTMLAudioElement | null = null;
let unlockedMedia = false;
let announcementSeq = 0;

type AudioContextCtor = typeof AudioContext;
type AudioElementCtor = new (src?: string) => HTMLAudioElement;

/** Short silent WAV used to unlock HTMLAudio playback during a user gesture. */
const SILENT_AUDIO_DATA_URI =
  "data:audio/wav;base64,UklGRoYBAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAATElTVBoAAABJTkZPSVNGVA4AAABMYXZmNjIuMTAuMTAxAGRhdGFAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const bufferCache = new Map<string, Promise<AudioBuffer>>();

function soundBaseUrl(): string {
  const base = (import.meta.env.BASE_URL || "/").replace(/\/?$/, "/");
  return `${base}sounds/en/`;
}

/** URL of a bundled English announcement clip (ball-1..75, bingo, win). */
export function englishSoundUrl(name: string): string {
  return `${soundBaseUrl()}${name}.mp3`;
}

function getAudioCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function getAudioElementCtor(): AudioElementCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { Audio?: AudioElementCtor };
  if (w.Audio) return w.Audio;
  return typeof Audio !== "undefined" ? Audio : null;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  const Ctor = getAudioCtor();
  if (!Ctor) return null;
  try {
    audioCtx = new Ctor();
  } catch {
    audioCtx = null;
  }
  return audioCtx;
}

function cancelSpeech(): void {
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis?.cancel();
    }
  } catch {
    // Speech is optional.
  }
}

function stopSource(): void {
  if (!activeSource) return;
  const source = activeSource;
  activeSource = null;
  try {
    source.onended = null;
    source.stop();
  } catch {
    // Already stopped or never started.
  }
  try {
    source.disconnect();
  } catch {
    // Audio is optional.
  }
}

function stopClip(): void {
  if (!activeClip) return;
  const clip = activeClip;
  activeClip = null;
  try {
    clip.onerror = null;
    clip.pause();
    clip.currentTime = 0;
  } catch {
    // Audio is optional.
  }
}

function loadBuffer(ctx: AudioContext, url: string): Promise<AudioBuffer> {
  let pending = bufferCache.get(url);
  if (!pending) {
    const promise = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to load announcement clip (${res.status})`);
      const data = await res.arrayBuffer();
      return await ctx.decodeAudioData(data);
    })();
    pending = promise;
    bufferCache.set(url, promise);
    promise.catch(() => {
      if (bufferCache.get(url) === promise) bufferCache.delete(url);
    });
  }
  return pending;
}

/** HTMLAudio fallback for browsers without Web Audio (or a blocked context). */
function playViaElement(url: string, onFailure: () => void): void {
  const Ctor = getAudioElementCtor();
  if (!Ctor) {
    onFailure();
    return;
  }
  try {
    stopClip();
    const clip = new Ctor(url);
    activeClip = clip;
    clip.preload = "auto";
    clip.volume = 1;
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      if (activeClip === clip) activeClip = null;
      onFailure();
    };
    clip.onerror = fail;
    const result = clip.play();
    if (result && typeof result.catch === "function") result.catch(fail);
  } catch {
    activeClip = null;
    onFailure();
  }
}

/** Primary path: decode the bundled English clip and play it via Web Audio. */
function playClip(name: string, fallback: () => void): void {
  const url = englishSoundUrl(name);
  const seq = announcementSeq;
  const stale = () => seq !== announcementSeq;
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    playViaElement(url, () => {
      if (!stale()) fallback();
    });
    return;
  }

  void (async () => {
    const buffer = await loadBuffer(ctx, url);
    if (stale()) return;
    if (ctx.state === "suspended") await ctx.resume();
    if (stale()) return;
    if (ctx.state !== "running") throw new Error("Audio context is not running");
    stopSource();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    activeSource = source;
    source.onended = () => {
      if (activeSource === source) activeSource = null;
    };
    source.start(0);
  })().catch(() => {
    if (stale()) return;
    playViaElement(url, () => {
      if (!stale()) fallback();
    });
  });
}

/**
 * Call from any user gesture (and on every tap/click/key) so mobile browsers
 * unlock the AudioContext before the first asynchronous ball call arrives.
 */
export function primeAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (ctx && ctx.state === "suspended") {
    try {
      void ctx.resume().catch(() => {});
    } catch {
      // Audio is optional.
    }
  }

  if (unlockedMedia) return;
  try {
    const Ctor = getAudioElementCtor();
    if (!Ctor) return;
    const unlock = new Ctor(SILENT_AUDIO_DATA_URI);
    unlock.volume = 0.01;
    const markUnlocked = () => {
      unlockedMedia = true;
    };
    const result = unlock.play();
    if (result && typeof result.then === "function") result.then(markUnlocked).catch(() => {});
    else markUnlocked();
  } catch {
    // Audio is optional.
  }
}

function playChime(notes: number[] = [660, 880]): void {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    notes.forEach((freq, i) => {
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + i * 0.11;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.075, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.17);
    });
  } catch {
    // Audio is optional.
  }
}

/** English SpeechSynthesis fallback when the bundled clip cannot play. */
function speak(text: string): void {
  try {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    if (!synth) return;
    const w = window as unknown as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance };
    const UtteranceCtor =
      w.SpeechSynthesisUtterance ??
      (typeof SpeechSynthesisUtterance !== "undefined" ? SpeechSynthesisUtterance : null);
    if (!UtteranceCtor) return;
    const utterance = new UtteranceCtor(text);
    utterance.lang = "en-US";
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;
    const voices = synth.getVoices?.() ?? [];
    const voice = voices.find((candidate) =>
      (candidate.lang || "").toLowerCase().replace("_", "-").startsWith("en"),
    );
    if (voice) utterance.voice = voice;
    synth.cancel();
    synth.speak(utterance);
  } catch {
    // Speech is optional.
  }
}

export function announceBall(n: number, muted: boolean): void {
  if (muted) return;
  const seq = ++announcementSeq;
  cancelSpeech();
  stopSource();
  stopClip();
  playChime();

  if (!Number.isInteger(n) || n < 1 || n > 75) {
    speak(String(n));
    return;
  }

  playClip(`ball-${n}`, () => {
    if (seq === announcementSeq) speak(`${letterFor(n)}, ${n}`);
  });
}

/** Play the "Bingo!" (or "Bingo! You won!") callout when a round finishes. */
export function announceBingo(muted: boolean, youWon = false): void {
  if (muted) return;
  const seq = ++announcementSeq;
  cancelSpeech();
  stopSource();
  stopClip();
  playChime([523.25, 659.25, 783.99, 1046.5]);

  playClip(youWon ? "win" : "bingo", () => {
    if (seq === announcementSeq) speak(youWon ? "Bingo! You won!" : "Bingo!");
  });
}

export function stopAnnouncements(): void {
  announcementSeq += 1;
  stopSource();
  stopClip();
  cancelSpeech();
}
