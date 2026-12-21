import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { readChampion } from "../media/practice.js";
import { ollamaWriter, type WrittenScript } from "../media/writer.js";
import { clock, makeOne, studioDeps } from "./studio-common.js";

// The model studio end to end, with no Town and no database: every step runs on the models on this PC.
//   pnpm studio:sample "Why you can't stop scrolling at night" rex,koda,vexa
// 1. the local writer (Ollama) writes one script for the topic
// 2. for each character: the director plans shots and emotions, the expressive voice speaks each line
//    (and re-records garbled takes), the picture model draws every shot and the vision model checks it,
//    the music model makes a track, and the editor cuts it all together
// Videos go to videos/studio-samples/<date>/<n>-<CHARACTER>.mp4, with the script and a diary of scores.
loadDotEnv();
const config = loadConfig();
const topic = process.argv[2] ?? "Why you can't stop scrolling your phone at night";
const looks = (process.argv[3] ?? "rex,koda,vexa").split(",").map((s) => s.trim()).filter(Boolean);
const mediaDir = config.MEDIA_DIR ?? path.join(process.cwd(), "..", "..", "videos");
const day = new Date().toISOString().slice(0, 10);
const out = path.join(mediaDir, "studio-samples", day);
mkdirSync(out, { recursive: true });
const deps = studioDeps(config, mediaDir, () => readChampion(mediaDir));
const say = clock();
if (!config.OLLAMA_URL) throw new Error("OLLAMA_URL is not set.");

const scriptFile = path.join(out, "script.json");
let script: WrittenScript;
if (existsSync(scriptFile) && process.env.NEW_SCRIPT !== "1") {
  script = JSON.parse(readFileSync(scriptFile, "utf8")) as WrittenScript;
  say(`Using today's script "${script.title}" (NEW_SCRIPT=1 writes a new one)`);
} else {
  say(`Writing a script about "${topic}"`);
  script = await ollamaWriter(config.OLLAMA_URL, config.OLLAMA_MODEL).write(topic, "");
  writeFileSync(scriptFile, JSON.stringify(script, null, 2));
  say(`Script "${script.title}": ${script.scenes.map((s) => s.narration).join(" ")}`);
}

for (const [n, look] of looks.entries()) {
  say(`${look}: starting`);
  const file = path.join(out, `${n + 1}-${look.toUpperCase()}.mp4`);
  const r = await makeOne(deps, script, look, n + 1, file, say);
  if (!r.ok) { say(`${look}: FAILED\n${r.output}`); continue; }
  appendFileSync(path.join(mediaDir, "studio-samples", "diary.jsonl"), JSON.stringify({ day, topic, look, title: script.title, seconds: r.seconds, pictures: r.pictures, wer: r.wer, score: r.score, file }) + "\n");
  say(`${look}: done, ${r.seconds} s video, ${r.story ? `pictures ${r.pictures.join("/")} out of 10, ` : "NOT the AI-picture look (see the note), "}score ${r.score} -> ${file}${r.output ? `\n${r.output}` : ""}`);
}
say("All done.");
