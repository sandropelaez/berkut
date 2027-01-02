import { existsSync, readFileSync, statSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import clips from "@/data/audioClips.json";
import { clipKey } from "./tts";

const cases: [string, string | null][] = JSON.parse(readFileSync("scripts/audio/clip-key-cases.json", "utf8"));
const names: Record<string, string> = clips;

describe("clipKey", () => {
  it.each(cases)("%j is read as %j", (text, key) => {
    expect(clipKey(text)).toBe(key);
  });
});

describe("clips", () => {
  it("stores every clip under the key the app looks up", () => {
    for (const key of Object.keys(names)) expect(clipKey(key)).toBe(key);
  });

  it("ships a sound file for every clip", () => {
    const missing = Object.values(names).filter((n) => {
      const file = `public/audio/${n}.mp3`;
      return !existsSync(file) || statSync(file).size < 500;
    });
    expect(missing).toEqual([]);
  });
});

describe("speaking", () => {
  const played: string[] = [];
  const spoken: { text: string; lang: string }[] = [];
  let voices: { lang: string }[] = [];
  let loads = true;

  beforeEach(() => {
    played.length = spoken.length = 0;
    voices = [];
    loads = true;
    class FakeAudio {
      src = "";
      pause() {}
      play() {
        played.push(this.src);
        return loads ? Promise.resolve() : Promise.reject(new Error("404"));
      }
    }
    const speechSynthesis = { getVoices: () => voices, cancel() {}, speak: (u: any) => spoken.push({ text: u.text, lang: u.lang }) };
    vi.stubGlobal("window", { speechSynthesis });
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("SpeechSynthesisUtterance", class { lang = ""; constructor(public text: string) {} });
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("plays the stored clip, whatever voices the device has", async () => {
    voices = [{ lang: "ru-RU" }, { lang: "kk-KZ" }];
    const { speakKazakh } = await import("./tts");
    speakKazakh("Қар");
    expect(played).toEqual([`/audio/${names["қар"]}.mp3`]);
    expect(spoken).toEqual([]);
  });

  it("uses the device's Kazakh voice when a text has no clip or the clip doesn't load", async () => {
    voices = [{ lang: "ru-RU" }, { lang: "kk-KZ" }];
    const { speakKazakh } = await import("./tts");
    speakKazakh("клипі жоқ сөйлем");
    loads = false;
    speakKazakh("Қар");
    await new Promise((r) => setTimeout(r));
    expect(spoken).toEqual([
      { text: "клипі жоқ сөйлем", lang: "kk-KZ" },
      { text: "қар", lang: "kk-KZ" },
    ]);
  });

  it("never reads Kazakh with a Russian voice, and hides the speaker instead", async () => {
    voices = [{ lang: "ru-RU" }];
    const { speakKazakh, speakerFor } = await import("./tts");
    speakKazakh("клипі жоқ сөйлем");
    expect(spoken).toEqual([]);
    expect(speakerFor("клипі жоқ сөйлем")).toBeUndefined();
    expect(speakerFor("-да / -де")).toBeUndefined();
    expect(speakerFor("қар")).toBeTypeOf("function");
  });
});
