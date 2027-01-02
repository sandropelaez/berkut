// Finds questions that show their own answer before the learner has picked one:
// "(house — үй)" above "__й", a reply that only repeats the line it answers, a
// suffix question that prints the finished word.
//
// Used three ways, so the same rules hold everywhere:
//  - validateUnits() fails the content build (and CI) on authored lessons,
//    the weekly lesson sync included;
//  - giveaway.test.ts runs it over every lesson in supabase/migrations;
//  - buildSession() drops a generated repeat that would give itself away.

import type { ExercisePrompt } from "@/core/types";
import { normalize } from "@/core/scoring";
import { toScript } from "@/core/transliterate";

const KAZAKH = /[\u0400-\u04ff]/;
export const hasKazakh = (s: string) => KAZAKH.test(s);

/** One spelling for both scripts: Кофе, Kofe → kofe; такси, taxi → taksi. */
const fold = (s: string) =>
  toScript(normalize(s), "LATIN")
    .toLowerCase()
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/x/g, "ks")
    .replace(/kh|q|c/g, "k")
    .replace(/y/g, "i");

const wordsOf = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Does `text` contain `phrase` as whole words, in either script? */
function shows(text: string, phrase: string): boolean {
  const p = wordsOf(phrase).join(" ");
  return p !== "" && ` ${wordsOf(text).join(" ")} `.includes(` ${p} `);
}

/** A number, or a word long enough to recognise across scripts (Алматы / Almaty). */
const isLandmark = (w: string) => /^\d+$/.test(w) || w.length >= 4;
const sameLandmark = (a: string, b: string) =>
  a === b || (!/\d/.test(a + b) && a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4));

/**
 * Names, numbers and loanwords in the question that only the right option
 * repeats: "… 1465 жылы …" next to a single option with 1465 in it.
 */
function onlyAnswerEchoes(asked: string, answer: string, wrong: string[]): string | undefined {
  const inPrompt = wordsOf(asked).filter(isLandmark);
  const echoes = (option: string, w: string) => wordsOf(option).some((x) => isLandmark(x) && sameLandmark(x, w));
  return inPrompt.find((w) => echoes(answer, w) && !wrong.some((o) => echoes(o, w)));
}

/** Why `prompt` gives its answer away; empty when it doesn't. */
export function giveaways(prompt: ExercisePrompt): string[] {
  const out: string[] = [];
  /** English text on screen while the question is open: no Kazakh belongs in it. */
  const english = (field: string, text: string | undefined) => {
    if (text && hasKazakh(text)) out.push(`Kazakh in the English ${field}: "${text}"`);
  };

  switch (prompt.type) {
    case "FILL_BLANK": {
      const { correctAns, hintEn } = prompt;
      const [before, after] = prompt.sentenceKkParts;
      english("hint", hintEn);
      // Single letters are too short to look for ("a" is an English word).
      if (hintEn && [...correctAns].length > 1 && shows(hintEn, correctAns)) out.push(`the hint shows "${correctAns}"`);
      // An ending may echo its pronoun (Біз мұғалімбіз); a whole word may not
      // stand, or have its stem, elsewhere in the sentence.
      if (!before || /\s$/.test(before)) {
        const answer = fold(correctAns);
        const seen = [before, after].flatMap(wordsOf).find((w) => w.length >= 4 && answer.startsWith(w));
        if (seen || shows(`${before} ${after}`, correctAns)) out.push(`the sentence already shows "${correctAns}"`);
      }
      break;
    }
    case "MULTIPLE_CHOICE": {
      const { correctAns, questionEn = "", promptKk = "" } = prompt;
      const wrong = prompt.options.filter((o) => o !== correctAns);
      const asked = `${questionEn} ${promptKk}`;
      // "Soft or strong?" names every option, which gives nothing away.
      if (shows(asked, correctAns) && !wrong.every((o) => shows(asked, o)))
        out.push(`the question shows "${correctAns}"`);
      // "-лар" next to "бала + ___ = балалар".
      const suffix = /^-([\u0400-\u04ff]+)/.exec(correctAns)?.[1];
      const finished = /=\s*([\u0400-\u04ff]+)/.exec(promptKk)?.[1];
      if (suffix && finished?.endsWith(suffix)) out.push(`the finished word shows "-${suffix}"`);
      if (promptKk && !hasKazakh(correctAns)) {
        const word = onlyAnswerEchoes(promptKk, correctAns, wrong);
        if (word) out.push(`only the right option repeats "${word}"`);
      }
      break;
    }
    case "TRANSLATE_KK_EN": {
      for (const o of prompt.options) english("options", o);
      const word = onlyAnswerEchoes(
        prompt.promptKk,
        prompt.correctAns,
        prompt.options.filter((o) => o !== prompt.correctAns),
      );
      if (word) out.push(`only the right option repeats "${word}"`);
      break;
    }
    case "TRANSLATE_EN_KK":
      english("sentence", prompt.promptEn);
      if (shows(prompt.promptEn, prompt.correctAns.join(" "))) out.push("the English shows the answer");
      // One word to pick: "university" next to университет. In a sentence a name
      // (Almaty → Алматыда) is only one tile of several.
      if (prompt.correctAns.length === 1) {
        const word = onlyAnswerEchoes(prompt.promptEn, prompt.correctAns[0]!, prompt.tiles.filter((t) => t !== prompt.correctAns[0]));
        if (word) out.push(`only the right tile repeats "${word}"`);
      }
      break;
    case "TYPE_ANSWER":
      english("sentence", prompt.promptEn);
      if (shows(prompt.promptEn, prompt.correctAns)) out.push("the English shows the answer");
      break;
    case "CHOOSE_REPLY":
      if (shows(prompt.lineKk, prompt.correctAns)) out.push("the right reply repeats the line");
      break;
    case "SPOT_MISTAKE":
      english("meaning", prompt.meaningEn);
      break;
    case "MATCH_PAIRS":
      for (const p of prompt.pairs) english("side of a pair", p.english);
      break;
  }
  return out;
}
