import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { readChampion } from "../media/practice.js";
import type { WrittenScript } from "../media/writer.js";
import { pickWriterModel, writersRoom } from "../media/room.js";
import { CHARACTERS } from "../media/director.js";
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

// A picture or clip model left in memory by an earlier job keeps the big writer from loading (22 Dec: "CUDA out of memory").
await deps.studio.pictures.free?.();
const writerModel = await pickWriterModel(config.OLLAMA_URL, config.WRITER_MODEL, config.OLLAMA_MODEL);
say(`Writers' room on ${writerModel}`);
// Each character gets its own script, written in its voice (reused today unless NEW_SCRIPT=1).
async function scriptFor(look: string): Promise<WrittenScript> {
  const file = path.join(out, `script-${look}.json`);
  if (existsSync(file) && process.env.NEW_SCRIPT !== "1") return JSON.parse(readFileSync(file, "utf8")) as WrittenScript;
  say(`${look}: writing a script about "${topic}"`);
  const room = writersRoom(config.OLLAMA_URL!, writerModel, { host: CHARACTERS[look]?.persona, log: (s) => say(`${look}: ${s}`) });
  const script = await room.write(topic, "");
  writeFileSync(file, JSON.stringify({ ...script, room: room.lastNotes }, null, 2));
  say(`${look}: "${script.title}": ${script.scenes.map((s) => s.narration).join(" ")}`);
  return script;
}

for (const [n, look] of looks.entries()) {
  const script = await scriptFor(look);
  say(`${look}: starting`);
  const file = path.join(out, `${n + 1}-${look.toUpperCase()}.mp4`);
  const r = await makeOne(deps, script, look, n + 1, file, say);
  if (!r.ok) { say(`${look}: FAILED\n${r.output}`); continue; }
  appendFileSync(path.join(mediaDir, "studio-samples", "diary.jsonl"), JSON.stringify({ day, topic, look, title: script.title, seconds: r.seconds, pictures: r.pictures, wer: r.wer, score: r.score, file }) + "\n");
  say(`${look}: done, ${r.seconds} s video, ${r.story ? `pictures ${r.pictures.length ? `${r.pictures.join("/")} out of 10` : "not checked"}, ` : "NOT the AI-picture look (see the note), "}score ${r.score} -> ${file}${r.output ? `\n${r.output}` : ""}`);
}
say("All done.");
