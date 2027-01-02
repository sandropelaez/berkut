// Kazakh pronunciation. Every text the app reads aloud has a clip made ahead of time with a
// Kazakh voice and checked by speech recognition (docs/audio.md), so it sounds the same on
// every phone. A text with no clip yet falls back to the device's own Kazakh voice if it has one.
// Never to another language's: a Russian voice can't say қ, ғ, ң, ө, ұ, ү, і, ә or һ.

import clipNames from "@/data/audioClips.json";

const clips: Record<string, string> = clipNames;

/**
 * The text as it is read aloud, which is also the key of its clip; null when it isn't
 * something to say (a suffix, a formula, a lone letter, an English question). Must match
 * clip_key() in scripts/audio/clip_text.py: both are tested on clip-key-cases.json.
 */
export function clipKey(text: string): string | null {
  const t = text
    .replace(/[*«»“”"]/g, "")
    .toLowerCase()
    .replace(/([.?!])\s*→\s*/g, "$1 ")
    .replace(/\s*→\s*/g, ", ")
    .trim()
    .replace(/\s+…\s+([^\s…])/g, ", $1")
    .replace(/(^|[.?!,])\s*[—–]\s*/g, "$1 ")
    .replace(/^[\s…]+|[\s….!,]+$/g, "")
    .replace(/\s+/g, " ");
  return t.length < 2 || /[a-z+_/=()…]|^-/.test(t) ? null : t;
}

function clipUrl(key: string): string | null {
  return clips[key] ? `/audio/${clips[key]}.mp3` : null;
}

function deviceVoice(): SpeechSynthesisVoice | undefined {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return undefined;
  return window.speechSynthesis.getVoices().find((v) => /^kk\b/i.test(v.lang));
}

function speakOnDevice(key: string): void {
  const voice = deviceVoice();
  if (!voice) return;
  const utterance = new SpeechSynthesisUtterance(key);
  utterance.lang = voice.lang;
  utterance.voice = voice;
  utterance.rate = 0.85;
  window.speechSynthesis.speak(utterance);
}

// One player for the whole app: a new tap cuts off the previous clip, and iOS
// keeps allowing sound on an element the learner has already started once.
let player: HTMLAudioElement | null = null;

export function speakKazakh(text: string): void {
  const key = clipKey(text);
  if (!key) return;
  player?.pause();
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();

  const url = clipUrl(key);
  if (!url) return speakOnDevice(key);
  player ??= new Audio();
  player.src = url;
  player.play().catch((e: unknown) => {
    // AbortError: another tap took over. Anything else: the clip didn't load.
    if (!(e instanceof DOMException && e.name === "AbortError")) speakOnDevice(key);
  });
}

/** The speaker button's action, or undefined when there is nothing that can say the text properly. */
export function speakerFor(text: string): (() => void) | undefined {
  const key = clipKey(text);
  return key && (clipUrl(key) || deviceVoice()) ? () => speakKazakh(text) : undefined;
}
