// The picture judge on real frames: `npx tsx evals/judge.eval.ts`. Scores the 30 shots of the three
// studio samples plus deliberately wrong pictures (another animal; a frame from another scene), and
// prints a table, so a change to the judge can be checked for a real spread before it goes live.
// All pictures are looked at first and compared after, so the graphics card swaps models once, not 66
// times. The looks are cached (JUDGE_LOOKS=fresh to redo them), so a change to the comparison is quick to try.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CHARACTERS, ollamaJudge, type Look } from "../src/media/director.js";
import { waitOllamaEmpty } from "../src/media/studio.js";

const videos = path.join(process.cwd(), "..", "..", "videos");
// The frames as they were on 21 Dec: the backup keeps them when a newer sample run replaces the slots.
const frames = process.env.JUDGE_FRAMES ?? videos;
const ollama = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
const judge = ollamaJudge(ollama, process.env.JUDGE_MODEL ?? "qwen2.5vl:3b", fetch, process.env.OLLAMA_MODEL ?? "qwen3:8b");
const script = JSON.parse(readFileSync(path.join(videos, "studio-samples", "2026-12-21", "script.json"), "utf8")) as { scenes: Array<{ narration: string }> };
const line = (i: number) => script.scenes[i]!.narration.replace(/\*/g, "");
const slot = (n: number) => {
  const id = `00000000-0000-4000-8000-00000000000${n}`;
  const own = path.join(frames, id, "v1");
  return existsSync(own) ? own : path.join(videos, id, "v1");
};
type Item = { what: string; file: string; line: string; brief: string; star: string; old: string; bad: boolean };
const items: Item[] = [];
type Plan = Array<{ shots: Array<{ action: string }> }>;
for (const [v, name] of (["rex", "koda", "vexa"] as const).entries()) {
  const dir = slot(v + 1);
  const plan = JSON.parse(readFileSync(path.join(dir, "plan.json"), "utf8")) as Plan;
  const old = JSON.parse(readFileSync(path.join(dir, "story.json"), "utf8")) as Array<{ image: string; score: number }>;
  for (const [i, sp] of plan.entries()) for (const [k, shot] of sp.shots.entries()) {
    const image = `shot_${i + 1}_${k + 1}.png`;
    items.push({ what: `${name} ${image}`, file: path.join(dir, image), line: line(i), brief: shot.action, star: CHARACTERS[name]!.look, old: String(old.find((o) => o.image === image)?.score ?? "-"), bad: false });
  }
}
const rexPlan = JSON.parse(readFileSync(path.join(slot(1), "plan.json"), "utf8")) as Plan;
for (const [what, file, i] of [
  ["BAD: a wolf photo for Rex's line 1", path.join(videos, "tool-tests", "zimage-wolf.png"), 0],
  ["BAD: rex scene-5 frame for line 1", path.join(slot(1), "shot_5_1.png"), 0],
  ["BAD: rex scene-1 frame for line 4", path.join(slot(1), "shot_1_1.png"), 3],
] as const) items.push({ what, file, line: line(i), brief: rexPlan[i]!.shots[0]!.action, star: CHARACTERS.rex!.look, old: "-", bad: true });

const outDir = path.join(videos, "judge-eval");
mkdirSync(outDir, { recursive: true });
const cacheFile = path.join(outDir, "looks.json");
const looks: Record<string, Look> = process.env.JUDGE_LOOKS !== "fresh" && existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) as Record<string, Look> : {};
let t = Date.now();
let looked = 0;
for (const it of items) {
  if (looks[it.what]) continue;
  looks[it.what] = await judge.look(readFileSync(it.file));
  looked++;
  writeFileSync(cacheFile, JSON.stringify(looks, null, 2));
}
if (looked) console.log(`looked at ${looked} pictures in ${((Date.now() - t) / 1000).toFixed(0)} s`);
await judge.release("look");
await waitOllamaEmpty(ollama);
t = Date.now();
const rows: Array<Item & { score: number; note: string }> = [];
for (const it of items) {
  const r = await judge.compare(looks[it.what]!, it.line, it.brief, it.star);
  rows.push({ ...it, score: r.score, note: r.note });
  console.log(`${it.what.padEnd(36)} old ${it.old.padStart(2)}  new ${String(r.score).padStart(2)} | ${r.note}`);
}
console.log(`compared ${rows.length} pictures in ${((Date.now() - t) / 1000).toFixed(0)} s`);
await judge.release("compare");
const good = rows.filter((r) => !r.bad).map((r) => r.score);
const hist = Array.from({ length: 11 }, (_, s) => good.filter((g) => g === s).length);
console.log("\nscore histogram (real shots) 0..10:", hist.join(" "), " mean", (good.reduce((a, b) => a + b, 0) / good.length).toFixed(1), " under 6:", good.filter((g) => g < 6).length);
writeFileSync(path.join(outDir, "results.json"), JSON.stringify(rows.map(({ what, old, score, note }) => ({ what, old, score, note })), null, 2));
