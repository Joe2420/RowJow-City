import { copyFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { AppDeps } from "../app.js";
import type { Config } from "../config.js";
import { noFootage } from "../media/footage.js";
import { aceStepMaker, noMusicMaker } from "../media/music.js";
import { videoScore, type Tuning } from "../media/practice.js";
import { DockerRenderer } from "../media/render.js";
import { studioKit } from "../media/studio.js";
import { KokoroVoice } from "../media/voice.js";
import type { WrittenScript } from "../media/writer.js";
import { mediaDirFor, renderVersion, type RenderJob } from "../routes/media.js";

/** The Town's media pieces without the Town: a stand-in database that only hands out version 1. */
export function studioDeps(config: Config, mediaDir: string, tuning: () => Tuning) {
  const db = { query: async (sql: string) => ({ rows: /max\(version\)/.test(sql) ? [{ n: 1 }] : [] }) } as unknown as AppDeps["db"];
  return {
    db,
    voice: new KokoroVoice(config.VOICE_URL),
    renderer: new DockerRenderer(config.MEDIA_IMAGE, config.STOP_FILE, undefined, config.MEDIA_MANIM_IMAGE, config.MEDIA_EDITOR_IMAGE),
    mediaDir,
    footage: noFootage,
    music: config.MUSIC_URL ? aceStepMaker(config.MUSIC_URL) : noMusicMaker,
    studio: studioKit(config, tuning),
  };
}

export const clock = () => { const t0 = Date.now(); return (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${s}`); };

/** Makes one video of the script with one character and copies it to `outFile`; returns its scores. */
export async function makeOne(deps: ReturnType<typeof studioDeps>, script: WrittenScript, look: string, slot: number, outFile: string, say: (s: string) => void) {
  // A fixed id per slot, so each run replaces that slot's last video.
  const taskId = `00000000-0000-4000-8000-${String(slot).padStart(12, "0")}`;
  const job: RenderJob = { look: look as RenderJob["look"], taskId, agentId: "studio", title: script.title, voice: "af_heart", format: "vertical", theme: "night", scenes: script.scenes.map((s) => ({ ...s, bullets: [] })), music: script.music, rerenderOf: null };
  const r = await renderVersion(deps, job, async (step) => say(`${look}: ${step}`));
  const dir = mediaDirFor(deps.mediaDir, taskId, r.version);
  const video = path.join(dir, "video.mp4");
  if (!r.ok || !existsSync(video)) return { ok: false as const, output: r.output };
  copyFileSync(video, outFile);
  const read = <T,>(f: string, d: T): T => { try { return JSON.parse(readFileSync(path.join(dir, f), "utf8")) as T; } catch { return d; } };
  const shots = read<Array<{ score?: number | null }>>("story.json", []);
  const pictures = shots.map((s) => s.score).filter((n): n is number => typeof n === "number"); // only the ones that were really checked
  const heard = read<{ wer: Array<number | null>; unclear?: string[]; words?: number }>("voice.json", { wer: [] });
  const wer = heard.wer.filter((w): w is number => w !== null), unclear = heard.unclear ?? [], words = heard.words ?? 0;
  return { ok: true as const, seconds: Math.round(r.durationMs / 1000), pictures, wer, unclear, words, score: videoScore(pictures, wer, words ? unclear.length / words : 0), story: shots.length > 0, output: r.output, dir };
}
