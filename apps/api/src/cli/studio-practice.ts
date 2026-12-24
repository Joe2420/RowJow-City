import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.js";
import { loadDotEnv } from "../env.js";
import { championScores, keepTrial, PRACTICE_TOPICS, practiceDir, readChampion, trialFor, type PracticeDay } from "../media/practice.js";
import { CHARACTERS } from "../media/director.js";
import { pickWriterModel, writersRoom } from "../media/room.js";
import { clock, makeOne, studioDeps } from "./studio-common.js";

// The studio's daily practice: one video a day with one setting changed; the better settings are kept.
//   pnpm studio:practice            (run it once a day, e.g. from Windows Task Scheduler at night)
// Writes videos/studio-practice/<date>-<character>.mp4, diary.jsonl (every day's settings and score)
// and champion.json (the best settings so far, which the Town's own videos use from the next video on).
loadDotEnv();
const config = loadConfig();
if (!config.OLLAMA_URL) throw new Error("OLLAMA_URL is not set.");
const mediaDir = config.MEDIA_DIR ?? path.join(process.cwd(), "..", "..", "videos");
const dir = practiceDir(mediaDir);
mkdirSync(dir, { recursive: true });
const diaryFile = path.join(dir, "diary.jsonl");
const diary: PracticeDay[] = existsSync(diaryFile) ? readFileSync(diaryFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as PracticeDay) : [];
const n = diary.length;
const say = clock();

const champion = readChampion(mediaDir);
// Day 0 makes the champion's baseline; after that every day tries one change.
const trial = n === 0 ? { tuning: champion, knob: "baseline" } : trialFor(champion, n - 1);
const looks = Object.keys(CHARACTERS);
const look = looks[n % looks.length]!;
const topic = process.argv[2] ?? PRACTICE_TOPICS[n % PRACTICE_TOPICS.length]!;
say(`Practice day ${n + 1}: ${look}, "${topic}", trying ${trial.knob} -> ${JSON.stringify(trial.tuning)}`);

const writerModel = await pickWriterModel(config.OLLAMA_URL, config.WRITER_MODEL, config.OLLAMA_MODEL);
const script = await writersRoom(config.OLLAMA_URL, writerModel, { host: CHARACTERS[look]?.persona, log: say }).write(topic, "");
const day = new Date().toISOString().slice(0, 10);
const file = path.join(dir, `${day}-${look}.mp4`);
const r = await makeOne(studioDeps(config, mediaDir, () => trial.tuning), script, look, 9, file, say);
if (!r.ok || !r.story || !r.pictures.length) { say(`No scored video today:\n${r.output}`); process.exit(1); }

const kept = n === 0 || keepTrial(r.score, championScores(diary));
if (kept) writeFileSync(path.join(dir, "champion.json"), JSON.stringify(trial.tuning, null, 2));
appendFileSync(diaryFile, JSON.stringify({ day, tuning: trial.tuning, knob: trial.knob, score: r.score, kept, topic, look, unclear: r.unclear, words: r.words } satisfies PracticeDay) + "\n");
say(`Score ${r.score} (pictures ${r.pictures.join("/")}, voice errors ${r.wer.map((w) => w.toFixed(2)).join("/") || "not checked"}, unclear words ${r.unclear.length} of ${r.words}${r.unclear.length ? `: ${r.unclear.join(", ")}` : ""}). ${kept ? "Kept: these settings are the new best." : "Dropped: the best settings stay."} Video: ${file}`);
