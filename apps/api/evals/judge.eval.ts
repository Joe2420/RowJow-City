// The picture judge on real frames: `npx tsx evals/judge.eval.ts`. Scores the 30 shots of the three
// studio samples plus deliberately wrong pictures (another animal; a frame from another scene), and
// prints a table, so a change to the judge can be checked for a real spread before it goes live.
import { readFileSync } from "node:fs";
import path from "node:path";
import { CHARACTERS, ollamaJudge } from "../src/media/director.js";

const videos = path.join(process.cwd(), "..", "..", "videos");
const judge = ollamaJudge(process.env.OLLAMA_URL ?? "http://127.0.0.1:11434", process.env.JUDGE_MODEL ?? "qwen2.5vl:3b", fetch, process.env.OLLAMA_MODEL ?? "qwen3:8b");
const script = JSON.parse(readFileSync(path.join(videos, "studio-samples", "2026-12-21", "script.json"), "utf8")) as { scenes: Array<{ narration: string }> };
const looks = ["rex", "koda", "vexa"] as const;
const rows: Array<{ what: string; old: string; score: number; note: string }> = [];
const line = (i: number) => script.scenes[i]!.narration.replace(/\*/g, "");
for (const [v, look] of looks.entries()) {
  const dir = path.join(videos, `00000000-0000-4000-8000-00000000000${v + 1}`, "v1");
  const plan = JSON.parse(readFileSync(path.join(dir, "plan.json"), "utf8")) as Array<{ shots: Array<{ action: string }> }>;
  const old = JSON.parse(readFileSync(path.join(dir, "story.json"), "utf8")) as Array<{ image: string; score: number }>;
  for (const [i, sp] of plan.entries()) for (const [k, shot] of sp.shots.entries()) {
    const image = `shot_${i + 1}_${k + 1}.png`;
    const r = await judge.score(readFileSync(path.join(dir, image)), line(i), shot.action, CHARACTERS[look]!.look);
    rows.push({ what: `${look} ${image}`, old: String(old.find((o) => o.image === image)?.score ?? "-"), ...r });
    console.log(rows.at(-1)!.what, r.score, "|", r.note);
  }
}
const rexPlan = JSON.parse(readFileSync(path.join(videos, "00000000-0000-4000-8000-000000000001", "v1", "plan.json"), "utf8")) as Array<{ shots: Array<{ action: string }> }>;
for (const [what, file, i] of [
  ["BAD: a wolf photo for Rex's line 1", path.join(videos, "tool-tests", "zimage-wolf.png"), 0],
  ["BAD: rex scene-5 frame for line 1", path.join(videos, "00000000-0000-4000-8000-000000000001", "v1", "shot_5_1.png"), 0],
  ["BAD: rex scene-1 frame for line 4", path.join(videos, "00000000-0000-4000-8000-000000000001", "v1", "shot_1_1.png"), 3],
] as const) {
  const r = await judge.score(readFileSync(file), line(i), rexPlan[i]!.shots[0]!.action, CHARACTERS.rex!.look);
  rows.push({ what, old: "-", ...r });
  console.log(what, r.score, "|", r.note);
}
await judge.release?.();
const good = rows.filter((r) => !r.what.startsWith("BAD")).map((r) => r.score);
const hist = Array.from({ length: 11 }, (_, s) => good.filter((g) => g === s).length);
console.log("\nscore histogram (real shots) 0..10:", hist.join(" "), " mean", (good.reduce((a, b) => a + b, 0) / good.length).toFixed(1));
console.log(JSON.stringify(rows));
