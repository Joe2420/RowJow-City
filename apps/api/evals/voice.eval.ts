// Voice bake-off: `npx tsx evals/voice.eval.ts`. The same three lines (hyped, calm, a question) for Rex
// and Koda on Qwen3-TTS and on Chatterbox, saved to videos/voice-bakeoff/, with the speech-to-text word
// error rate and the seconds each line took. One model on the graphics card at a time.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CHARACTERS, voiceFor, type Emotion } from "../src/media/director.js";
import { chatterboxVoice, wavDurationMs, wordErrorRate } from "../src/media/voice.js";
import { speachesTranscriber } from "../src/media/words.js";

const out = path.join(process.cwd(), "..", "..", "videos", "voice-bakeoff");
mkdirSync(out, { recursive: true });
const ears = speachesTranscriber(process.env.WHISPER_URL ?? "http://127.0.0.1:8001", process.env.WHISPER_MODEL ?? "Systran/faster-whisper-small", { timeoutMs: 120_000 });
const lines: Array<[string, Emotion, string]> = [
  ["hyped", "hyped", "Put the phone across the room tonight, and watch what happens! You just took your brain back!"],
  ["calm", "calm", "Your eyes get heavy. The room goes quiet. And for once, nothing is asking for your attention."],
  ["question", "playful", "It's three in the morning, and your thumb is still moving. Who's really in charge here, you or the phone?"],
];
const engines = [
  { name: "qwen3", url: process.env.QWEN_TTS_URL ?? "http://127.0.0.1:8005" },
  { name: "chatterbox", url: "http://127.0.0.1:8004" },
];
const rows: Array<Record<string, string | number>> = [];
for (const e of engines) {
  const voice = chatterboxVoice(e.url);
  if (!await voice.up()) { console.log(`${e.name}: not running at ${e.url}`); continue; }
  // The first request loads the model; that time is reported apart from the lines.
  const t = Date.now();
  await voice.speak("Ready when you are.", { exaggeration: 0.6, cfg_weight: 0.4, temperature: 0.8, speaker: "rex" });
  console.log(`${e.name}: first line incl. loading the model ${((Date.now() - t) / 1000).toFixed(1)} s`);
  for (const look of ["rex", "koda"]) for (const [name, emotion, text] of lines) {
    const c = CHARACTERS[look]!;
    const t0 = Date.now();
    const wav = await voice.speak(text, { ...voiceFor(emotion, 0, c), speaker: look, voice: c.voice, seed: 7 });
    const secs = (Date.now() - t0) / 1000;
    writeFileSync(path.join(out, `${look}-${name}-${e.name}.wav`), wav);
    const heard = await ears.transcribe(wav, "take.wav", "en");
    rows.push({ engine: e.name, who: look, line: name, wer: Number(wordErrorRate(text, heard.text).toFixed(3)), makeSeconds: Number(secs.toFixed(1)), audioSeconds: Number((wavDurationMs(wav) / 1000).toFixed(1)), heard: heard.text.trim() });
    console.log(JSON.stringify(rows.at(-1)));
  }
  await voice.free?.();
}
writeFileSync(path.join(out, "results.json"), JSON.stringify(rows, null, 2));
for (const e of engines) {
  const own = rows.filter((r) => r.engine === e.name);
  const mean = (k: string) => own.reduce((n, r) => n + Number(r[k]), 0) / own.length;
  if (own.length) console.log(`${e.name}: mean word error ${(mean("wer") * 100).toFixed(1)}%, ${mean("makeSeconds").toFixed(1)} s per line, ${(mean("makeSeconds") / mean("audioSeconds")).toFixed(2)} s per second of speech`);
}
