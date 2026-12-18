import { letterFor } from "./bingo";

/**
 * Optional ball announcements: a short Web Audio chime plus a SpeechSynthesis
 * call ("N, 45"). Both are best-effort and silently skipped when unavailable
 * or when the speaker toggle is muted.
 */

let audioCtx: AudioContext | null = null;

type AudioContextCtor = typeof AudioContext;

function getAudioCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Call from a user gesture so mobile browsers allow audio later. */
export function primeAudio(): void {
  try {
    const Ctor = getAudioCtor();
    if (!Ctor) return;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === "suspended") void audioCtx.resume();
  } catch {
    // Audio is optional.
  }
}

function playChime(): void {
  try {
    primeAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const notes = [660, 880];
    notes.forEach((freq, i) => {
      const ctx = audioCtx;
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + i * 0.11;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.085, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  } catch {
    // Audio is optional.
  }
}

export function announceBall(n: number, muted: boolean): void {
  if (muted) return;
  playChime();
  try {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    if (!synth) return;
    const utterance = new SpeechSynthesisUtterance(`${letterFor(n)}, ${n}`);
    utterance.lang = "en-US";
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;
    synth.cancel();
    synth.speak(utterance);
  } catch {
    // Speech is optional.
  }
}

export function stopAnnouncements(): void {
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}
