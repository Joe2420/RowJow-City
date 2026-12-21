import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { aceStepMaker, noMusicMaker } from "../media/music.js";
import { DockerRenderer } from "../media/render.js";
import { studioKit } from "../media/studio.js";
import { KokoroVoice } from "../media/voice.js";
import { ollamaWriter } from "../media/writer.js";
import { noFootage } from "../media/footage.js";
import { mediaDirFor, renderVersion, type RenderJob } from "../routes/media.js";
import type { AppDeps } from "../app.js";

// The model studio end to end, with no Town and no database: every step runs on the models on this PC.
//   pnpm studio:sample "Why you can't stop scrolling at night" rex,koda,vexa
// 1. the local writer (Ollama) writes one script for the topic
// 2. for each character: the director plans shots and emotions, the expressive voice speaks each line,
//    the picture model draws every shot and the vision model checks it, the music model makes a track,
//    and the editor cuts it all together
// Videos go to videos/studio-samples/<date>/<n>-<CHARACTER>.mp4, with the script and each shot's score.
loadDotEnv();
const config = loadConfig();
const topic = process.argv[2] ?? "Why you can't stop scrolling at night";
const looks = (process.argv[3] ?? "rex,koda,vexa").split(",").map((s) => s.trim()).filter(Boolean);
const mediaDir = config.MEDIA_DIR ?? path.join(process.cwd(), "..", "..", "videos");
const day = new Date().toISOString().slice(0, 10);
const out = path.join(mediaDir, "studio-samples", day);
mkdirSync(out, { recursive: true });

// A stand-in for the database: renderVersion asks for the next version number and records the result.
const db = { query: async (sql: string) => ({ rows: /max\(version\)/.test(sql) ? [{ n: 1 }] : [] }) } as unknown as AppDeps["db"];
const deps = {
  db,
  voice: new KokoroVoice(config.VOICE_URL),
  renderer: new DockerRenderer(config.MEDIA_IMAGE, config.STOP_FILE, undefined, config.MEDIA_MANIM_IMAGE, config.MEDIA_EDITOR_IMAGE),
  mediaDir,
  footage: noFootage,
  music: config.MUSIC_URL ? aceStepMaker(config.MUSIC_URL) : noMusicMaker,
  studio: studioKit(config),
};

const t0 = Date.now();
const say = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${s}`);
if (!config.OLLAMA_URL) throw new Error("OLLAMA_URL is not set.");

const scriptFile = path.join(out, "script.json");
let script: Awaited<ReturnType<ReturnType<typeof ollamaWriter>["write"]>>;
if (existsSync(scriptFile) && process.env.NEW_SCRIPT !== "1") {
  script = JSON.parse(readFileSync(scriptFile, "utf8"));
  say(`Using today's script "${script.title}" (NEW_SCRIPT=1 writes a new one)`);
} else {
  say(`Writing a script about "${topic}"`);
  script = await ollamaWriter(config.OLLAMA_URL, config.OLLAMA_MODEL).write(topic, "");
  writeFileSync(scriptFile, JSON.stringify(script, null, 2));
  say(`Script "${script.title}": ${script.scenes.map((s) => s.narration).join(" ")}`);
}

for (const [n, look] of looks.entries()) {
  // A fixed id per character, so each run replaces that character's last sample.
  const taskId = `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`;
  const job: RenderJob = { look: look as RenderJob["look"], taskId, agentId: "studio-sample", title: script.title, voice: "af_heart" as RenderJob["voice"], format: "vertical", theme: "night" as RenderJob["theme"], scenes: script.scenes.map((s) => ({ ...s, bullets: [] })), music: script.music, rerenderOf: null };
  say(`${look}: starting`);
  const r = await renderVersion(deps, job, async (step) => say(`${look}: ${step}`));
  const dir = mediaDirFor(mediaDir, taskId, r.version);
  const video = path.join(dir, "video.mp4");
  if (!r.ok || !existsSync(video)) { say(`${look}: FAILED\n${r.output}`); continue; }
  const name = `${n + 1}-${look.toUpperCase()}.mp4`;
  copyFileSync(video, path.join(out, name));
  let scores: number[] = [];
  try { scores = (JSON.parse(readFileSync(path.join(dir, "story.json"), "utf8")) as Array<{ score?: number }>).map((s) => s.score ?? 10); } catch { /* not the story look */ }
  const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  // The studio's diary: one line per video, so day-to-day progress can be compared.
  appendFileSync(path.join(mediaDir, "studio-samples", "diary.jsonl"), JSON.stringify({ day, topic, look, title: script.title, seconds: Math.round(r.durationMs / 1000), pictureScore: avg, file: path.join(out, name), note: r.output.slice(0, 300) }) + "\n");
  say(`${look}: done, ${(r.durationMs / 1000).toFixed(1)} s video${avg !== null ? `, pictures scored ${avg.toFixed(1)}/10 on average` : ""} -> ${path.join(out, name)}`);
}
say("All done.");
