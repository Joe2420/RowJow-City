import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadDotEnv } from "../env.js";
import { captionLines, MAX_AUDIO_BYTES, speachesTranscriber, toSrt } from "../media/words.js";

//   pnpm media:captions <video or audio file> [language, e.g. en or de]
// Writes <file>.srt (captions to upload with the video) and <file>.words.json
// (word timings in ms) next to the file. Uses faster-whisper on your PC
// (`pnpm whisper:up` first). No model credits.
loadDotEnv();
const [arg, language] = process.argv.slice(2);
// pnpm runs this from apps/api; a relative path means relative to where you typed the command.
const file = arg ? path.resolve(process.env.INIT_CWD ?? process.cwd(), arg) : "";
const base = process.env.WHISPER_URL || "http://127.0.0.1:8001";
const model = process.env.WHISPER_MODEL || "Systran/faster-whisper-small";
if (!file || !existsSync(file)) {
  console.error("Usage: pnpm media:captions <video or audio file> [language]");
  process.exit(1);
}
if (statSync(file).size > MAX_AUDIO_BYTES) {
  console.error(`That file is over ${MAX_AUDIO_BYTES / 1_000_000} MB. Cut it into parts first.`);
  process.exit(1);
}
const t = speachesTranscriber(base, model);
console.log(`Listening to ${path.basename(file)} with ${model} (the first run downloads the model, about 500 MB)...`);
const started = Date.now();
const r = await t.transcribe(readFileSync(file), path.basename(file), language).catch((e: Error) => {
  console.error(/fetch failed|ECONNREFUSED/.test(e.message) ? `Speech-to-text is not running at ${base}. Start it with \`pnpm whisper:up\`.` : e.message);
  process.exit(1);
});
const stem = file.replace(/\.[^.\\/]+$/, "");
writeFileSync(`${stem}.srt`, toSrt(captionLines(r.words)));
writeFileSync(`${stem}.words.json`, JSON.stringify(r.words));
console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s: ${r.words.length} words${r.language ? `, language ${r.language}` : ""}.`);
console.log(`Captions: ${stem}.srt`);
console.log(`Word timings: ${stem}.words.json`);
