import { letterFor } from "./bingo";

/**
 * Optional ball announcements: a short Web Audio chime plus either a bundled
 * Amharic voice clip or an English SpeechSynthesis call ("N, 45"). Both are
 * best-effort and silently skipped when unavailable or when muted.
 */

export type AnnouncementLanguage = "am" | "en";

let audioCtx: AudioContext | null = null;
let activeClip: HTMLAudioElement | null = null;
let unlockedMedia = false;
let announcementSeq = 0;

type AudioContextCtor = typeof AudioContext;
type AudioElementCtor = new (src?: string) => HTMLAudioElement;

/** Short silent WAV used to unlock HTMLAudio playback during a user gesture. */
const SILENT_AUDIO_DATA_URI =
  "data:audio/wav;base64,UklGRoYBAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAATElTVBoAAABJTkZPSVNGVA4AAABMYXZmNjIuMTAuMTAxAGRhdGFAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const AM_LETTERS: Record<string, string> = {
  B: "ቢ",
  I: "አይ",
  N: "ኤን",
  G: "ጂ",
  O: "ኦ",
};

const AM_NUMBERS = [
  "",
  "አንድ",
  "ሁለት",
  "ሶስት",
  "አራት",
  "አምስት",
  "ስድስት",
  "ሰባት",
  "ስምንት",
  "ዘጠኝ",
  "አስር",
  "አስራ አንድ",
  "አስራ ሁለት",
  "አስራ ሶስት",
  "አስራ አራት",
  "አስራ አምስት",
  "አስራ ስድስት",
  "አስራ ሰባት",
  "አስራ ስምንት",
  "አስራ ዘጠኝ",
  "ሃያ",
  "ሃያ አንድ",
  "ሃያ ሁለት",
  "ሃያ ሶስት",
  "ሃያ አራት",
  "ሃያ አምስት",
  "ሃያ ስድስት",
  "ሃያ ሰባት",
  "ሃያ ስምንት",
  "ሃያ ዘጠኝ",
  "ሰላሳ",
  "ሰላሳ አንድ",
  "ሰላሳ ሁለት",
  "ሰላሳ ሶስት",
  "ሰላሳ አራት",
  "ሰላሳ አምስት",
  "ሰላሳ ስድስት",
  "ሰላሳ ሰባት",
  "ሰላሳ ስምንት",
  "ሰላሳ ዘጠኝ",
  "አርባ",
  "አርባ አንድ",
  "አርባ ሁለት",
  "አርባ ሶስት",
  "አርባ አራት",
  "አርባ አምስት",
  "አርባ ስድስት",
  "አርባ ሰባት",
  "አርባ ስምንት",
  "አርባ ዘጠኝ",
  "አምሳ",
  "አምሳ አንድ",
  "አምሳ ሁለት",
  "አምሳ ሶስት",
  "አምሳ አራት",
  "አምሳ አምስት",
  "አምሳ ስድስት",
  "አምሳ ሰባት",
  "አምሳ ስምንት",
  "አምሳ ዘጠኝ",
  "ስልሳ",
  "ስልሳ አንድ",
  "ስልሳ ሁለት",
  "ስልሳ ሶስት",
  "ስልሳ አራት",
  "ስልሳ አምስት",
  "ስልሳ ስድስት",
  "ስልሳ ሰባት",
  "ስልሳ ስምንት",
  "ስልሳ ዘጠኝ",
  "ሰባ",
  "ሰባ አንድ",
  "ሰባ ሁለት",
  "ሰባ ሶስት",
  "ሰባ አራት",
  "ሰባ አምስት",
] as const;

function soundBaseUrl(): string {
  const base = (import.meta.env.BASE_URL || "/").replace(/\/?$/, "/");
  return `${base}sounds/am/`;
}

/** URL of a bundled Amharic sound clip (ball-1..75, bingo, win). */
export function amharicSoundUrl(name: string): string {
  return `${soundBaseUrl()}${name}.mp3`;
}

/** Amharic text fallback for browsers where bundled clip playback fails. */
export function amharicBallText(n: number): string {
  const letter = AM_LETTERS[letterFor(n)] ?? "";
  const number = Number.isInteger(n) && n >= 1 && n <= 75 ? AM_NUMBERS[n] : String(n);
  return `${letter}፣ ${number}`;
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

function cancelSpeech(): void {
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis?.cancel();
    }
  } catch {
    // Speech is optional.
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

function playClip(url: string, onFailure: () => void): void {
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

/** Call from a user gesture so mobile browsers allow audio later. */
export function primeAudio(): void {
  try {
    const Ctor = getAudioCtor();
    if (Ctor) {
      if (!audioCtx) audioCtx = new Ctor();
      if (audioCtx.state === "suspended") void audioCtx.resume();
    }
  } catch {
    // Audio is optional.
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
    primeAudio();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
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

function hasSpeechVoice(languagePrefix: string): boolean {
  try {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    const voices = window.speechSynthesis?.getVoices?.() ?? [];
    return voices.some((voice) =>
      (voice.lang || "").toLowerCase().replace("_", "-").startsWith(languagePrefix),
    );
  } catch {
    return false;
  }
}

function speak(text: string, lang: string, voicePrefix?: string): void {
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
    utterance.lang = lang;
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;
    if (voicePrefix) {
      const voices = synth.getVoices?.() ?? [];
      const voice = voices.find((candidate) =>
        (candidate.lang || "").toLowerCase().replace("_", "-").startsWith(voicePrefix),
      );
      if (voice) utterance.voice = voice;
    }
    synth.cancel();
    synth.speak(utterance);
  } catch {
    // Speech is optional.
  }
}

function speakAmharicBall(n: number): void {
  if (hasSpeechVoice("am")) {
    speak(amharicBallText(n), "am-ET", "am");
  } else {
    speak(`${letterFor(n)}, ${n}`, "en-US");
  }
}

export function announceBall(
  n: number,
  muted: boolean,
  language: AnnouncementLanguage = "am",
): void {
  if (muted) return;
  const seq = ++announcementSeq;
  cancelSpeech();
  playChime();

  if (language === "en") {
    stopClip();
    speak(`${letterFor(n)}, ${n}`, "en-US");
    return;
  }

  // Preferred path: a bundled Amharic voice clip that works even when the
  // device has no Amharic text-to-speech voice installed.
  playClip(amharicSoundUrl(`ball-${n}`), () => {
    if (seq !== announcementSeq) return;
    speakAmharicBall(n);
  });
}

/** Play the Amharic "Bingo!" callout when a round finishes with winners. */
export function announceBingo(
  muted: boolean,
  language: AnnouncementLanguage = "am",
  youWon = false,
): void {
  if (muted) return;
  const seq = ++announcementSeq;
  cancelSpeech();
  playChime([523.25, 659.25, 783.99, 1046.5]);

  if (language === "en") {
    stopClip();
    speak(youWon ? "Bingo! You won!" : "Bingo!", "en-US");
    return;
  }

  playClip(amharicSoundUrl(youWon ? "win" : "bingo"), () => {
    if (seq !== announcementSeq) return;
    if (hasSpeechVoice("am")) {
      speak(youWon ? "ቢንጎ! እንኳን ደስ አለዎት!" : "ቢንጎ!", "am-ET", "am");
    } else {
      speak(youWon ? "Bingo! You won!" : "Bingo!", "en-US");
    }
  });
}

export function stopAnnouncements(): void {
  announcementSeq += 1;
  stopClip();
  cancelSpeech();
}
