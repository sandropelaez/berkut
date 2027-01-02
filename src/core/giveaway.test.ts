import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { beginnerUnits } from "@/content/beginner";
import { compileLesson, fill, kk, match, mcKk, reply, validateUnits } from "@/content/builders";
import { giveaways } from "./giveaway";
import { MIN_SPARE_TILES, buildSession } from "./session";
import type { Exercise, ExercisePrompt, Lesson, Vocab } from "./types";

const MIGRATIONS = resolve(__dirname, "../../supabase/migrations");
const unsql = (s: string) => s.replace(/''/g, "'");

/**
 * Every lesson as the migrations leave it: later files win, as in the database.
 * Units 0–7 come from the TypeScript source instead, since 013 is built from it
 * and retires the lessons those units held before.
 */
function allLessons(): Lesson[] {
  const prompts = new Map<string, ExercisePrompt>();
  const vocab = new Map<string, Vocab[]>();
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(resolve(MIGRATIONS, file), "utf8");
    for (const m of sql.matchAll(/\('(u\d+-[^']+)',[^{}]*?'(\{(?:[^']|'')*\})'::jsonb/g))
      prompts.set(m[1]!, JSON.parse(unsql(m[2]!)) as ExercisePrompt);
    for (const m of sql.matchAll(/\('(v-(u\d+)-[^']+)',\s*'u\d+',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'\)/g))
      vocab.set(m[2]!, [...(vocab.get(m[2]!) ?? []), { id: m[1]!, kazakh: unsql(m[3]!), english: unsql(m[4]!) }]);
  }

  const lessons = new Map<string, Lesson>();
  const add = (unit: string, lessonId: string, words: Vocab[], exercise: Exercise) => {
    const lesson = lessons.get(lessonId) ?? {
      id: lessonId, unitId: Number(unit.slice(1)), order: 0, titleKk: "", titleEn: "", vocab: words, exercises: [],
    };
    lesson.exercises.push(exercise);
    lessons.set(lessonId, lesson);
  };
  for (const u of beginnerUnits) {
    const words = u.vocab.map(([id, kazakh, english]) => ({ id, kazakh, english }));
    for (const l of u.lessons)
      for (const e of compileLesson(l)) add(u.id, l.id, words, { id: e.id, type: e.type, prompt: e.prompt });
  }
  const order = (id: string) => Number(/-e(\d+)$/.exec(id)?.[1] ?? 0);
  for (const [id, prompt] of [...prompts].sort(([a], [b]) => order(a) - order(b))) {
    const unit = id.split("-")[0]!;
    if (Number(unit.slice(1)) < 8) continue;
    add(unit, id.replace(/-e\d+$/, ""), vocab.get(unit) ?? [], { id, type: prompt.type, prompt });
  }
  return [...lessons.values()];
}

// Deterministic Math.random stand-in (mulberry32).
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("giveaways", () => {
  const why = (item: { prompt: ExercisePrompt }) => giveaways(item.prompt).join("; ");

  it("catches an answer written in the question", () => {
    expect(why(fill("", "л", "ұ", ["ү", "ө"], "son / boy — ұл"))).toMatch(/Kazakh in the English hint/);
    expect(why(fill("Біздің ", " қала.", "қаламыз", ["үйіміз"], "Our city is a city."))).toMatch(/already shows/);
    expect(why(fill("Астанасы — ", "", "Алматы", ["Шымкент"], "The capital was Almaty."))).toMatch(/hint shows/);
    expect(why(reply("Қайырлы таң!", "Good morning!", "Қайырлы таң!", ["Қайырлы түн!"]))).toMatch(/repeats the line/);
    expect(why(kk("метро", "metro", ["tram", "train"]))).toMatch(/only the right option/);
    expect(why(kk("1465 жылы құрылды.", "Founded in 1465.", ["It is old.", "It is gone."]))).toMatch(/1465/);
    expect(why(match([["мектептер", "-тер (voiceless)"], ["үй", "house"], ["ұл", "son"]]))).toMatch(/side of a pair/);
    expect(
      why({
        prompt: {
          type: "MULTIPLE_CHOICE",
          questionEn: "Which suffix?",
          promptKk: "бала + ___ = балалар",
          options: ["-лар", "-лер"],
          correctAns: "-лар",
        },
      }),
    ).toMatch(/finished word/);
  });

  it("leaves fair questions alone", () => {
    for (const item of [
      fill("", "л", "ұ", ["ү", "ө"], "son / boy"),
      fill("Біз мұғалім", ".", "біз", ["быз", "міз"], "We are teachers."),
      kk("Алматы үлкен қала.", "Almaty is a big city.", ["Where is Almaty?", "Almaty is far."]),
      mcKk("Which vowel is soft?", "і", ["ы", "а"]),
      reply("Қайырлы таң!", "Good morning!", "Сәлем!", ["Сау бол!"]),
    ])
      expect(why(item)).toBe("");
    const soft = { type: "MULTIPLE_CHOICE" as const, questionEn: "Is the last vowel soft or strong?", promptKk: "үй", options: ["Soft", "Strong"], correctAns: "Soft" };
    expect(giveaways(soft)).toEqual([]);
  });

  it("fails the content build, which the weekly lesson sync runs", () => {
    const unit = structuredClone(beginnerUnits[0]!);
    unit.lessons[0]!.items[2] = fill("", "й", "ү", ["ұ", "ө"], "house — үй");
    expect(() => validateUnits([unit])).toThrow(/u0-b1-e3 gives its answer away/);
  });
});

describe("every lesson", () => {
  const lessons = allLessons();

  it("is read from the migrations", () => {
    expect(new Set(lessons.map((l) => l.unitId)).size).toBeGreaterThanOrEqual(31);
    expect(lessons.flatMap((l) => l.exercises).length).toBeGreaterThan(1200);
  });

  it("asks no question that shows its own answer", () => {
    const found = lessons
      .flatMap((l) => l.exercises)
      .filter((e) => e.type !== "LISTENING")
      .flatMap((e) => giveaways(e.prompt).map((why) => `${e.id}: ${why}`));
    expect(found).toEqual([]);
  });

  it("keeps Kazakh out of the English of its words (the daily review shows both)", () => {
    const found = lessons.flatMap((l) => l.vocab).filter((v) => /[\u0400-\u04ff]/.test(v.english));
    expect(found).toEqual([]);
  });

  it("builds sessions whose repeats don't give themselves away either", () => {
    const found = new Set<string>();
    for (const lesson of lessons)
      for (let seed = 1; seed <= 15; seed++)
        for (const { exercise } of buildSession(lesson, seeded(seed))) {
          const p = exercise.prompt;
          for (const why of giveaways(p)) found.add(`${exercise.id}: ${why}`);
          if (p.type === "TRANSLATE_EN_KK" && p.tiles.length - p.correctAns.length < MIN_SPARE_TILES)
            found.add(`${exercise.id}: only ${p.tiles.length - p.correctAns.length} spare tiles`);
        }
    expect([...found]).toEqual([]);
  });
});
