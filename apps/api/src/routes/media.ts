import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent, requireOwner } from "../auth.js";
import { withTransaction, type Db } from "../db.js";
import { cleanScene } from "../media/clean.js";
import { ChartSchema, MANIM_LICENCE } from "../media/chart.js";
import { MOODS, MUSIC_CHOICES, MUSIC_LICENCE, PICTURE_LICENCE, musicLibrary, pickTrack, pictureJob, scenePictures, stageLook, trackBeats, type MusicChoice } from "../media/look.js";
import { FORMAT_NAMES, FORMATS, type FormatName, type Scene } from "../media/render.js";
import { framesFor, QUALITY_BAR, shotCount, speechTimeline, storyShots, type Quality, type StoryPlan } from "../media/edit.js";
import { lookOfPicture } from "../media/palette.js";
import { FOOTAGE_LICENCE, stageFootage } from "../media/footage.js";
import { THEME_NAMES, type ThemeName } from "../media/style.js";
import { readStop } from "../stop.js";
import { checkedTake, MediaError, unclearWords, VOICE_LICENCE, VOICES, wavDurationMs, type VoiceName } from "../media/voice.js";
import { nextOpening, pickRules, rulesText, tagRender } from "../media/videolab.js";
import { transitionTask } from "./tasks.js";
import { MOTION_CHARACTERS, motionScript, type MotionCharacter } from "../media/motion.js";
import { STYLES } from "../media/practice.js";
import { mp4Ms } from "../channel/plan.js";
import { CHARACTERS, CLIP_LOOKS, motionPrompt, shotPrompt, VOICE_REFERENCE, voiceFor, type ClipCheck, type ScenePlan } from "../media/director.js";

const LOOKS = ["rex", "koda", "vexa", "byte", "bull", "spook", "cartoon", "kinetic", "sketch", "footage"] as const;
type Look = (typeof LOOKS)[number];
import { authorise, refuse, taskFor, taskTarget } from "./gateway.js";

/**
 * Video and Media (Phase 7). The Producer's tools: read the brief and the
 * report it is based on, have the Town voice and render a script, and hand
 * the draft in. The Town writes every file and runs every command itself;
 * the agent only supplies validated scene text. Nothing is published:
 * the owner downloads the video, and media.publish stays behind gate G2.
 */

const Uuid = z.object({ id: z.string().uuid() });
const Version = z.object({ id: z.string().uuid(), version: z.coerce.number().int().min(1).max(10_000) });
const SceneBody = z.object({
  heading: z.string().trim().min(1).max(120),
  bullets: z.array(z.string().trim().min(1).max(160)).max(5),
  narration: z.string().trim().min(20).max(900),
  visual: z.string().trim().max(400).optional(),
  footage: z.string().trim().max(120).optional(),
  chart: ChartSchema.optional(),
});
const RenderBody = z.object({
  title: z.string().trim().min(1).max(200),
  voice: z.enum(VOICES as unknown as [VoiceName, ...VoiceName[]]),
  format: z.enum(FORMAT_NAMES as [FormatName, ...FormatName[]]).default("vertical"),
  theme: z.enum(THEME_NAMES as [ThemeName, ...ThemeName[]]).default("night"),
  scenes: z.array(SceneBody).min(1).max(10),
  music: z.enum(MUSIC_CHOICES as unknown as [MusicChoice, ...MusicChoice[]]).default("none"),
}).refine((b) => b.scenes.reduce((n, s) => n + s.narration.length, 0) <= 6000, { message: "narration is longer than 6000 characters in total" });
/**
 * joe's own script (17 Dec 2026, "yes why not if its good"): the owner types the lines and the Town makes
 * the video exactly as for the Producer, without a model call, so videos can be made while credits are out.
 */
const OwnScene = SceneBody.extend({ bullets: z.array(z.string().trim().min(1).max(160)).max(5).default([]) });
const OwnScriptBody = z.object({
  title: z.string().trim().min(1).max(200),
  voice: z.enum(VOICES as unknown as [VoiceName, ...VoiceName[]]).default("am_michael"),
  format: z.enum(FORMAT_NAMES as [FormatName, ...FormatName[]]).default("vertical"),
  theme: z.enum(THEME_NAMES as [ThemeName, ...ThemeName[]]).default("night"),
  /** "auto" = the first mood that has a track in the music library on this PC, else none. */
  music: z.enum([...MUSIC_CHOICES, "auto"] as unknown as [string, ...string[]]).default("auto"),
  /** "cartoon": the mascot in his night den (default); "kinetic": bold motion typography; "sketch": hand-drawn
   * ink on paper; "footage": stock clips. */
  look: z.enum(LOOKS).default("cartoon"),
  scenes: z.array(OwnScene).min(1).max(10),
}).refine((b) => b.scenes.reduce((n, s) => n + s.narration.length, 0) <= 6000, { message: "narration is longer than 6000 characters in total" });

/** A video from only a topic: the local scriptwriter writes it. */
const TopicBody = z.object({
  topic: z.string().trim().min(3).max(300),
  notes: z.string().trim().max(1500).default(""),
  voice: z.enum(VOICES as unknown as [VoiceName, ...VoiceName[]]).default("am_michael"),
  music: z.enum([...MUSIC_CHOICES, "auto"] as unknown as [string, ...string[]]).default("auto"),
  look: z.enum(LOOKS).default("cartoon"),
});

/** The motion studio (Rex and Koda): a topic for the local scriptwriter, or a script of your own. */
export const StudioBody = z.object({
  topic: z.string().trim().min(3).max(300).optional(),
  notes: z.string().trim().max(1500).default(""),
  title: z.string().trim().min(1).max(200).optional(),
  // Who tells it. Left out: Rex and Koda take turns.
  who: z.enum(MOTION_CHARACTERS).optional(),
  scenes: z.array(z.object({ heading: z.string().trim().max(120).default(""), narration: z.string().trim().min(1).max(600) })).min(1).max(8).optional(),
}).refine((b) => Boolean(b.topic) !== Boolean(b.scenes), { message: "give either a topic or scenes" })
  .refine((b) => !b.scenes || Boolean(b.title), { message: "a script of your own needs a title" });
const PickBody = z.object({ who: z.enum(["rex", "koda"]), words: z.string().trim().max(300).optional() });

/** Draft posts for each platform. Text only: the Town never posts (social.post and media.publish stay behind G2). */
const Posts = z.object({
  youtubeTitle: z.string().trim().max(100).default(""),
  youtubeDescription: z.string().trim().max(1000).default(""),
  tiktok: z.string().trim().max(500).default(""),
  instagram: z.string().trim().max(500).default(""),
  x: z.string().trim().max(280).default(""),
}).partial();
const SubmitBody = z.object({ summaryMd: z.string().min(20).max(20_000), posts: Posts.optional() });

export const MEDIA_LICENCES = [VOICE_LICENCE, "FFmpeg (LGPL/GPL build) for rendering", "DejaVu fonts (free licence)"];

interface RenderRow { id: string; version: number; title: string; script: Scene[]; voice: string; format: FormatName; theme: string; script_hash: string; ok: boolean; duration_ms: number; bytes: string; file_sha256: string | null; output_tail: string; runtime_ms: number; created_at: Date; agent_id: string; music: string | null; pictures: number; charts: number; rerender_of: number | null; footage_clips: number; quality_score: number | null; quality: Quality | null; voice_only: boolean }

/** What one render needs; shared by the Producer's render and the owner's "render again". */
export interface RenderJob { look?: Look; taskId: string; agentId: string; title: string; voice: VoiceName; format: FormatName; theme: ThemeName; scenes: Scene[]; music: MusicChoice; rerenderOf: number | null }
interface RenderOutcome {
  version: number; ok: boolean; durationMs: number; bytes: number; output: string; pictures: number; charts: number; music: string | null; voiceDown?: string;
  /** Footage edit only: clips used and the quality gate's verdict. */
  footageClips: number; quality: Quality | null;
}

/**
 * Voices the script, stages the scene pictures and the music track found on
 * the owner's PC, renders, and records the new version. Narration, pictures
 * and music copies are deleted afterwards; the video and its captions stay.
 */
export async function renderVersion({ db, voice, renderer, mediaDir, footage, music, studio }: Pick<AppDeps, "db" | "voice" | "renderer" | "mediaDir" | "footage" | "music" | "studio">, job: RenderJob, progress: (step: string) => Promise<void>): Promise<RenderOutcome> {
  // Markdown and hashtag marks never reach the picture or the voice.
  job = { ...job, scenes: job.scenes.map(cleanScene) };
  const { taskId: id } = job;
  const v = (await db.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_media_renders WHERE task_id = $1", [id])).rows[0]!.n;
  const dir = mediaDirFor(mediaDir, id, v);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const hash = scriptHash(job.title, job.voice, job.scenes, `${job.format}/${job.theme}/${job.music}`);
  let look = { pictures: 0, music: null as string | null };
  let result: { ok: boolean; durationMs: number; bytes: number; sha: string | null; output: string; runtimeMs: number; charts: number; quality: Quality | null; edits: string[]; voiceOnly: boolean };
  let clips = 0;
  let footageNote = "";
  let musicNote = "";
  let voiceDown: string | undefined;
  try {
    // The story look (21 Dec): a character from CHARACTERS, a director's plan, AI pictures and a voice with emotion.
    const character = job.look ? CHARACTERS[job.look] : undefined;
    let plan: ScenePlan[] | null = null;
    let musicBrief: string | null = null;
    if (character && job.format === "vertical" && studio.director.enabled && await studio.picturesUp()) {
      await progress("Directing: planning the shots and the emotion of each line");
      try { const film = await studio.director.plan(job.scenes, character); plan = film.scenes; musicBrief = film.music; } catch (e) { footageNote = `The director could not plan the shots (${(e as Error).message.slice(0, 120)}), so the drawn look was used.\n`; }
    }
    if (plan) await studio.gpuIdle();
    const expressive = plan && await studio.expressive.up();
    // Each character speaks in their own narrator voice: a synthetic Kokoro voice that the expressive voice
    // learns from a short clip (21 Dec evening). The built-in voice if that fails.
    const narrator = expressive && character && await studio.expressive.prepareVoice?.(character.voice, () => voice.speak(VOICE_REFERENCE, character.voice as VoiceName)) ? character.voice : undefined;
    if (expressive) await progress(`Voice: ${narrator ? `${character!.name}'s own narrator voice` : "the built-in voice"}`);
    const voiceChecks: Array<number | null> = [];
    const unclear: string[] = [];
    for (const [i, s] of job.scenes.entries()) {
      await progress(`Recording the narration (scene ${i + 1} of ${job.scenes.length})`);
      const said = s.narration.replace(/\*/g, ""); // *stars* only mark words to make big on screen
      const spoken = expressive && plan
        ? await (async () => { const take = await checkedTake(studio.expressive, studio.ears, said, { ...voiceFor(plan[i]!.emotion, studio.tuning().voiceBoost, character), speaker: job.look, ...(narrator ? { voice: narrator } : {}) }); voiceChecks.push(take.wer); unclear.push(...unclearWords(said, take.heard ?? [])); if (take.heard?.length) writeFileSync(path.join(dir, `scene_${i + 1}.heard.json`), JSON.stringify(take.heard)); return { wav: take.wav, words: null }; })()
        : voice.speakTimed ? await voice.speakTimed(said, job.voice) : { wav: await voice.speak(said, job.voice), words: null };
      writeFileSync(path.join(dir, `scene_${i + 1}.wav`), spoken.wav);
      if (spoken.words) writeFileSync(path.join(dir, `scene_${i + 1}.words.json`), JSON.stringify(spoken.words));
    }
    // Vertical shorts get real footage when a free Pexels key is set; if any scene finds none, the picture style is used.
    // The cartoon (default for the "Make a video" card since joe's 20 Dec ask): the mascot acts it out, no stock footage. Agent renders keep footage until they ask for it.
    // All three drawn looks are made by the editor from the same acts; look.txt says which (and is kept, so a re-render keeps it).
    if (plan && character) {
      // One 6 GB graphics card: the voice is freed first, then all pictures are drawn, then the picture
      // model is freed while the vision model checks them, then weak ones are redrawn once and checked again.
      await studio.expressive.free?.();
      const story: Array<StoryPlan & { score: number | null; note: string; clipCheck?: { faults: string[]; change: number } }> = [];
      try {
        // The voice is recorded, so every shot's length is known before anything is drawn: a very short scene
        // gets fewer shots, and each clip is made as long as its shot (it never has to stop on its last frame).
        const time = speechTimeline(dir, job.scenes);
        plan = plan.map((sp, i) => ({ ...sp, shots: sp.shots.slice(0, shotCount(time.sceneMs[i]!, sp.shots.length)) }));
        const name = (i: number, k: number) => `shot_${i + 1}_${k + 1}.png`;
        const cuts = new Map(storyShots(plan.flatMap((sp, i) => sp.shots.map((shot, k) => ({ scene: i + 1, shot: k + 1, image: name(i, k), camera: shot.camera }))), time.words, time.sceneStarts, time.total, time.starred).map((x) => [x.image, x]));
        const shots = plan.flatMap((sp, i) => sp.shots.map((shot, k) => {
          const on = cuts.get(name(i, k))!;
          // What is said over this very shot; the whole scene when that is only a scrap.
          const said = time.words.filter((w) => w.start >= on.start - 50 && w.start < on.end - 50).map((w) => w.word);
          return { i, k, shot, emotion: sp.emotion, ms: on.end - on.start, prompt: shotPrompt(shot, character, sp.emotion, STYLES[studio.tuning().style] ?? STYLES[0]), line: said.length >= 5 ? said.join(" ") : job.scenes[i]!.narration.replace(/\*/g, "") };
        }));
        const pngs: Buffer[] = [];
        for (const [n, s] of shots.entries()) {
          await progress(`Drawing picture ${n + 1} of ${shots.length}`);
          pngs.push(await studio.pictures.draw(s.prompt, { width: 768, height: 1344, seed: 1000 + s.i * 10 + s.k }));
        }
        const checks: Array<{ score: number | null; note: string }> = shots.map(() => ({ score: null, note: "not checked" }));
        if (studio.judge.enabled) {
          await studio.pictures.free?.();
          try {
            const checkAll = async (which: number[], pics: (n: number) => Buffer) => {
              const items = which.map((n) => ({ png: pics(n), line: shots[n]!.line, brief: shots[n]!.shot.action, ...(shots[n]!.shot.text ? { text: shots[n]!.shot.text } : {}) }));
              if (studio.judge.scoreAll) return studio.judge.scoreAll(items, character.look, (what, k) => progress(`${what} picture ${which[k]! + 1} of ${shots.length}`));
              const out: Array<{ score: number; note: string }> = [];
              for (const [k, it] of items.entries()) { await progress(`Checking picture ${which[k]! + 1} of ${shots.length}`); out.push(await studio.judge.score(it.png, it.line, it.brief, character.look, it.text)); }
              return out;
            };
            for (const [n, c] of (await checkAll(shots.map((_, n) => n), (n) => pngs[n]!)).entries()) checks[n] = c;
            const weak = shots.map((_, n) => n).filter((n) => (checks[n]!.score ?? 10) < 7);
            if (weak.length) {
              await studio.judge.release?.();
              await studio.gpuIdle();
              const again = new Map<number, Buffer>();
              for (const n of weak) {
                await progress(`Redrawing picture ${n + 1} (scored ${checks[n]!.score}/10: ${checks[n]!.note.slice(0, 60)})`);
                again.set(n, await studio.pictures.draw(`${shots[n]!.shot.action.replace(/\.$/, "")}, clearly visible. ${shots[n]!.prompt}`, { width: 768, height: 1344, seed: 5000 + shots[n]!.i * 10 + shots[n]!.k }));
              }
              await studio.pictures.free?.();
              const seconds = await checkAll(weak, (n) => again.get(n)!);
              for (const [k, n] of weak.entries()) if (seconds[k]!.score > (checks[n]!.score ?? 0)) { pngs[n] = again.get(n)!; checks[n] = seconds[k]!; }
            }
          } catch (e) {
            // The pictures stand, but nobody may read them as checked.
            footageNote += `The picture check stopped (${(e as Error).message.slice(0, 120)}).\n`;
            await progress(`The picture check stopped: ${(e as Error).message.slice(0, 120)}`);
          }
          await studio.judge.release?.();
        }
        await studio.pictures.free?.();
        // Every checked picture is brought to life by the image-to-video model; a shot that fails stays a still.
        type Clip = { file: string; ms: number };
        const clips = new Map<number, Clip>();
        const animate = async (n: number, again?: ClipCheck): Promise<Clip | null> => {
          const s = shots[n]!;
          try {
            const c = await studio.clips.animate(pngs[n]!, motionPrompt(s.shot, character, s.emotion, again?.still), { seed: (again ? 7000 : 2000) + s.i * 10 + s.k, frames: framesFor(s.ms) });
            const file = `shot_${s.i + 1}_${s.k + 1}${again ? "b" : ""}.mp4`;
            writeFileSync(path.join(dir, file), c.mp4);
            return { file, ms: c.ms };
          } catch (e) { footageNote += `Shot ${n + 1}${again ? " was not redone" : " stayed a still"} (${(e as Error).message.slice(0, 100)}).\n`; return null; }
        };
        if (studio.clips.enabled) {
          await studio.gpuIdle();
          for (const [n, s] of shots.entries()) {
            await progress(`Animating shot ${n + 1} of ${shots.length} (${(s.ms / 1000).toFixed(1)} s)`);
            const c = await animate(n);
            if (c) clips.set(n, c);
          }
          await studio.clips.free?.();
        }
        // The clip check (22 Dec: stray marks at the edges, brown eyes turning blue): three frames of each clip
        // against its picture. A clip that drifts, or hardly moves, is made once more, and the better one stays.
        const clipChecks = new Map<number, ClipCheck>();
        const look = async (which: Array<[number, Clip | undefined]>) => {
          const items: Array<{ picture: Buffer; frames: Buffer[] }> = [];
          for (const [n, c] of which) items.push({ picture: pngs[n]!, frames: c && renderer.frames ? await renderer.frames(dir, c.file, CLIP_LOOKS.map((u) => u * (c.ms - 60))).catch(() => []) : [] });
          return studio.judge.checkClips!(items, character, (k) => progress(`Checking clip ${which[k]![0] + 1} of ${shots.length}`));
        };
        if (studio.judge.enabled && studio.judge.checkClips) {
          try {
            for (const [n, c] of (await look(shots.map((_, n) => [n, clips.get(n)]))).entries()) clipChecks.set(n, c);
            const bad = [...clipChecks].filter(([n, c]) => clips.has(n) && c.faults.length).map(([n]) => n);
            await studio.judge.release?.();
            if (bad.length) {
              await studio.gpuIdle();
              const second = new Map<number, Clip>();
              for (const n of bad) {
                await progress(`Redoing clip ${n + 1} (${clipChecks.get(n)!.faults.join(", ").slice(0, 90)})`);
                const c = await animate(n, clipChecks.get(n));
                if (c) second.set(n, c);
              }
              await studio.clips.free?.();
              const seen = await look([...second]);
              for (const [k, [n, c]] of [...second].entries()) {
                const better = seen[k]!.faults.length < clipChecks.get(n)!.faults.length;
                rmSync(path.join(dir, better ? clips.get(n)!.file : c.file), { force: true });
                if (better) { clips.set(n, c); clipChecks.set(n, seen[k]!); }
              }
            }
          } catch (e) { footageNote += `Not every clip could be checked (${(e as Error).message.slice(0, 100)}).\n`; }
          await studio.judge.release?.();
        }
        for (const [n, s] of shots.entries()) {
          const image = name(s.i, s.k);
          writeFileSync(path.join(dir, image), pngs[n]!);
          const clip = clips.get(n);
          const check = clipChecks.get(n);
          // The text takes its colours and its place from the picture.
          const pictured = (() => { try { return lookOfPicture(pngs[n]!); } catch { return undefined; } })();
          story.push({ scene: s.i + 1, shot: s.k + 1, image, camera: s.shot.camera, score: checks[n]!.score, note: checks[n]!.note, ...(clip ? { clip: clip.file, clipMs: clip.ms } : {}), ...(check ? { face: check.face, clipCheck: { faults: check.faults, change: check.change } } : {}), ...(pictured ? { look: pictured } : {}) });
        }
        writeFileSync(path.join(dir, "story.json"), JSON.stringify(story));
        writeFileSync(path.join(dir, "plan.json"), JSON.stringify(plan));
        // What the practice scores: each voice take's word error rate (null = not checked) and the words that were not said clearly.
        writeFileSync(path.join(dir, "voice.json"), JSON.stringify({ wer: voiceChecks, unclear, words: job.scenes.reduce((n, s) => n + s.narration.split(/\s+/).filter(Boolean).length, 0), tuning: studio.tuning() }));
      } catch (e) { footageNote = `The pictures could not all be drawn (${(e as Error).message.slice(0, 120)}), so the drawn look was used.\n`; rmSync(path.join(dir, "story.json"), { force: true }); }
      if (!existsSync(path.join(dir, "story.json"))) job = { ...job, look: "byte" };
    }
    // A fresh track for this video from the music maker on this PC; the library is the fallback.
    let track = pickTrack(mediaDir, job.music, id);
    if (job.music !== "none" && music.enabled) {
      await progress("Making the music");
      await studio.gpuIdle();
      const secs = job.scenes.reduce((n, _, i) => n + wavDurationMs(readFileSync(path.join(dir, `scene_${i + 1}.wav`))) / 1000 + 0.4, 0);
      try {
        const file = await music.make(mediaDir, job.music, secs, `${id.slice(0, 8)}v${v}`, musicBrief ?? undefined);
        if (file) { const beats = trackBeats(file); track = { file, mood: job.music, name: path.basename(file), ...(beats ? { beats } : {}) }; }
      } catch (e) { musicNote = `New music could not be made (${(e as Error).message.slice(0, 160)}), so ${track ? "a library track" : "no music"} was used.\n`; }
    }
    look = stageLook(dir, scenePictures(mediaDir, id, job.scenes.length), track);
    const cartoon = !!job.look && job.look !== "footage" && job.format === "vertical";
    writeFileSync(path.join(dir, "look.txt"), cartoon ? job.look! : "footage");
    if (cartoon) writeFileSync(path.join(dir, "cartoon.on"), "1");
    else if (footage.enabled && job.format === "vertical") {
      await progress("Finding stock footage");
      try {
        const got = await stageFootage(dir, footage, job.scenes);
        clips = got ? got.scenes.reduce((n, c) => n + c.length, 0) : 0;
        if (!got) footageNote = "No footage found for every scene, so the picture style was used.\n";
      } catch (e) { footageNote = `Footage search failed (${(e as Error).message.slice(0, 200)}), so the picture style was used.\n`; }
    }
    await progress(`Rendering the video${clips ? ` from ${clips} stock clips` : look.pictures ? ` with ${look.pictures} picture(s)` : ""}${look.music ? " and music" : ""}`);
    const r = await renderer.render(dir, job.scenes, job.format, job.theme);
    const made = r.exitCode === 0 && existsSync(r.file);
    const data = made ? readFileSync(r.file) : null;
    result = {
      ok: made, durationMs: r.durationMs, bytes: data?.length ?? 0, sha: data ? createHash("sha256").update(data).digest("hex") : null, output: `${footageNote}${musicNote}${r.output}`.slice(-4000), runtimeMs: r.runtimeMs, charts: made ? r.charts ?? 0 : 0,
      quality: made ? r.quality ?? null : null, edits: made ? r.edits ?? [] : [], voiceOnly: made && existsSync(path.join(dir, "video_voice_only.mp4")),
    };
  } catch (e) {
    result = { ok: false, durationMs: 0, bytes: 0, sha: null, output: (e as Error).message.slice(0, 1000), runtimeMs: 0, charts: 0, quality: null, edits: [], voiceOnly: false };
    if (e instanceof MediaError && e.code === "voice_unavailable") voiceDown = e.message;
  }
  // Narration files, picture and music copies are only inputs; the video and its captions are what is kept.
  for (const f of readdirSync(dir)) {
    if (/^scene_\d+(\.(wav|words\.json|heard\.json|png|jpg|webp)|_chart\.mov)$/.test(f) || /^clip_\d+_\d+\.mp4$/.test(f) || ["music.audio", "beats.json", "charts.json", "chart.py", "manim", "cartoon.on"].includes(f)) rmSync(path.join(dir, f), { recursive: true, force: true });
  }
  if (voiceDown) return { version: v, ok: false, durationMs: 0, bytes: 0, output: voiceDown, pictures: 0, charts: 0, music: null, voiceDown, footageClips: 0, quality: null };
  await db.query(
    `INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, duration_ms, bytes, file_sha256, output_tail, runtime_ms, format, theme, music, pictures, rerender_of, charts, footage_clips, quality_score, quality, voice_only)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
    [id, job.agentId, v, job.title, JSON.stringify(job.scenes), job.voice, hash, result.ok, result.durationMs, result.bytes, result.sha, result.output, result.runtimeMs, job.format, job.theme, look.music, look.pictures, job.rerenderOf, result.charts,
      result.ok ? clips : 0, result.quality?.score ?? null, result.quality ? JSON.stringify(result.quality) : null, result.voiceOnly],
  );
  // Video Lab: record which playbook rules this video really has, so real results can judge them.
  if (result.ok && job.scenes[0]) await tagRender(db, id, v, job.scenes[0].heading, result.durationMs, result.edits);
  return { version: v, ok: result.ok, durationMs: result.durationMs, bytes: result.bytes, output: result.ok ? `${footageNote}${musicNote}` : result.output, pictures: look.pictures, charts: result.charts, music: look.music, footageClips: result.ok ? clips : 0, quality: result.quality };
}

/** The look a version was made in (older versions have no note: footage). */
function lookOf(dir: string): Look {
  try { const l = readFileSync(path.join(dir, "look.txt"), "utf8").trim(); return (LOOKS as readonly string[]).includes(l) ? l as Look : "footage"; } catch { return "footage"; }
}

export const scriptHash = (title: string, voice: string, scenes: Scene[], look: string) => createHash("sha256").update(JSON.stringify({ title, voice, look, scenes })).digest("hex");

/** The newest style guide whose report the Auditor approved, or null. */
async function styleGuide(db: AppDeps["db"]): Promise<{ taskId: string; title: string; bodyMd: string } | null> {
  const r = await db.query<{ id: string; title: string; body_md: string }>(
    `SELECT t.id, t.title, rep.body_md FROM media_style_guides g JOIN tasks t ON t.id = g.task_id
       JOIN LATERAL (SELECT body_md FROM task_reports WHERE task_id = t.id ORDER BY version DESC LIMIT 1) rep ON true
      WHERE t.status IN ('approved', 'completed') ORDER BY g.created_at DESC LIMIT 1`,
  );
  return r.rows[0] ? { taskId: r.rows[0].id, title: r.rows[0].title, bodyMd: r.rows[0].body_md } : null;
}

export const STYLE_RESEARCH = {
  title: "Research what makes short-form videos go viral (2026)",
  purpose: "A style guide for the Video and Media department's Producer, who makes vertical shorts for Instagram Reels, YouTube Shorts, TikTok and X about trading, finance tools and tech.",
  acceptance: [
    "Find what makes short vertical videos perform well right now, with examples and creator or platform guides as sources. Cover:",
    "1. Hooks in the first 1 to 3 seconds (wording patterns that work).",
    "2. Length, pacing and how often the picture should change.",
    "3. Caption and on-screen text style, and motion.",
    "4. Voice and tone, structure, and calls to action.",
    "5. Titles, captions and hashtags per platform.",
    "6. What to avoid: platform rules on finance content, clickbait that gets penalised, misleading money claims.",
    "End with a numbered checklist a scriptwriter can follow for a 20 to 60 second text-and-voice short.",
  ].join("\n"),
};

export function mediaDirFor(root: string, taskId: string, version: number): string {
  return path.join(root, z.string().uuid().parse(taskId), `v${version}`);
}

export function agentMediaRoutes({ config, db, voice, renderer, mediaDir, footage, music, studio }: AppDeps): FastifyPluginAsync {
  const usdPerEur = config.USD_PER_EUR;
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));
    const me = (req: { principal: { id: string } | null }) => req.principal!.id;

    async function allow(agentId: string, taskId: string, payload: unknown) {
      return withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, taskId);
        if (!on || on.reviewing || !["assigned", "in_progress"].includes(on.task.status)) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const auth = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "media.draft", scope: { type: "department", id: on.task.department_id }, payload, target: taskTarget(on.task) });
        if (!auth.ok) return auth;
        return { ok: true as const, task: on.task };
      });
    }
    async function progress(agentId: string, taskId: string, step: string) {
      const r = await db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1 AND status = 'in_progress'", [taskId, step.slice(0, 200)]);
      if (r.rowCount) await recordAudit(db, { actorType: "agent", actorId: agentId, action: "task.progress", targetType: "task", targetId: taskId, args: { step: step.slice(0, 200) }, outcome: "succeeded" });
    }

    // The brief: the task, the report it came from (if any), and what the Town can do.
    app.get("/media/:id/brief", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const on = await taskFor(db, me(req), id);
      if (!on) return refuse(reply, "task_not_found_or_not_yours");
      const src = await db.query<{ id: string; title: string; body_md: string }>(
        `SELECT p.id, p.title, r.body_md FROM tasks t JOIN tasks p ON p.id = t.parent_task_id
           JOIN LATERAL (SELECT body_md FROM task_reports WHERE task_id = p.id ORDER BY version DESC LIMIT 1) r ON true
          WHERE t.id = $1`,
        [id],
      );
      const last = await db.query<RenderRow>("SELECT * FROM task_media_renders WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id]);
      const guide = await styleGuide(db);
      const rules = await pickRules(db);
      return {
        styleGuide: guide,
        // Video Lab playbook: rules that won on our own videos, and one or two to test in this one.
        videoRules: rulesText(rules),
        themes: THEME_NAMES,
        source: src.rows[0] ? { taskId: src.rows[0].id, title: src.rows[0].title, bodyMd: src.rows[0].body_md } : null,
        voices: VOICES,
        enabled: voice.enabled && renderer.enabled,
        formats: FORMAT_NAMES,
        // Moods that have at least one track in the music library on the owner's PC.
        music: music.enabled ? [...MOODS] : MOODS.filter((m) => musicLibrary(mediaDir).some((t) => t.mood === m)),
        last: last.rows[0] ? { version: last.rows[0].version, title: last.rows[0].title, voice: last.rows[0].voice, format: last.rows[0].format, scenes: last.rows[0].script, ok: last.rows[0].ok } : null,
      };
    });

    // Voice and render a script. Every render is kept, with its exact script.
    app.post("/media/:id/render", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = RenderBody.parse(req.body);
      if (!voice.enabled || !renderer.enabled) return reply.code(424).send({ error: "media_off", detail: "Video and Media is switched off (MEDIA=off)." });
      const ok = await allow(agentId, id, { taskId: id, op: "render", scenes: b.scenes.length });
      if (!ok.ok) return refuse(reply, ok.reason);
      const out = await renderVersion({ db, voice, renderer, mediaDir, footage, music, studio }, { taskId: id, agentId, title: b.title, voice: b.voice, format: b.format, theme: b.theme, scenes: b.scenes, music: b.music, rerenderOf: null }, (step) => progress(agentId, id, step));
      if (out.voiceDown) {
        await recordAudit(db, { actorType: "agent", actorId: agentId, action: "media.render", targetType: "task", targetId: id, args: { version: out.version, error: "voice_unavailable" }, outcome: "failed" });
        return reply.code(424).send({ error: "voice_unavailable", detail: out.voiceDown });
      }
      await recordAudit(db, { actorType: "agent", actorId: agentId, action: "media.render", targetType: "task", targetId: id, args: { version: out.version, format: b.format, theme: b.theme, scenes: b.scenes.length, voice: b.voice, music: out.music, pictures: out.pictures, durationMs: out.durationMs }, outcome: out.ok ? "succeeded" : "failed" });
      const { voiceDown: _, ...shown } = out;
      return shown;
    });

    // Hand in: the report is the Producer's summary plus what the Town itself made and measured.
    app.post("/media/:id/submit", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = SubmitBody.parse(req.body);
      const on = await withTransaction(db, async (tx) => {
        const t = await taskFor(tx, agentId, id);
        if (!t || t.reviewing || !["assigned", "in_progress"].includes(t.task.status)) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const auth = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "doc.draft", scope: { type: "department", id: t.task.department_id }, payload: { taskId: id, op: "submit" }, target: taskTarget(t.task) });
        return auth.ok ? { ok: true as const } : auth;
      });
      if (!on.ok) return refuse(reply, on.reason);
      const last = (await db.query<RenderRow>("SELECT * FROM task_media_renders WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id])).rows[0];
      if (!last) return reply.code(409).send({ error: "nothing_rendered" });
      const q = last.quality;
      const problems = !last.ok ? [`Render v${last.version} failed: ${last.output_tail.slice(-300)}`]
        : q && !q.pass ? [`Quality ${q.score}/100 ${q.score < QUALITY_BAR ? `is under the bar of ${QUALITY_BAR}` : "fails a must-pass check"}: ${q.checks.filter((c) => !c.ok).map((c) => `${c.must ? "must pass: " : ""}${c.name} (${c.detail})`).join(", ")}.`] : [];
      const checks = { kind: "media" as const, ok: problems.length === 0, problems, qualityScore: q?.score ?? null, renderVersion: last.version, format: last.format, scriptHash: last.script_hash, fileSha256: last.file_sha256 };
      const fmt = FORMATS[last.format] ?? FORMATS.landscape;
      const p = b.posts ?? {};
      const posts = [
        p.youtubeTitle || p.youtubeDescription ? `- **YouTube Shorts**: ${p.youtubeTitle ?? ""}${p.youtubeDescription ? ` / ${p.youtubeDescription}` : ""}` : "",
        p.tiktok ? `- **TikTok**: ${p.tiktok}` : "",
        p.instagram ? `- **Instagram**: ${p.instagram}` : "",
        p.x ? `- **X**: ${p.x}` : "",
      ].filter(Boolean);
      const secs = Math.round(last.duration_ms / 1000);
      const body = [
        b.summaryMd.trim(),
        "",
        "## Video",
        `Draft v${last.version}: "${last.title}", ${last.format === "vertical" ? "vertical 9:16 for Reels, Shorts, TikTok and X" : "landscape 16:9"} (${fmt.w}x${fmt.h}), ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} long, ${(Number(last.bytes) / 1_048_576).toFixed(1)} MB, voice ${last.voice}, ${last.script.length} scene(s). Not published.`,
        "",
        ...(q ? [
          `## Quality check: ${q.score}/100 ${q.pass ? "(passes)" : q.score < QUALITY_BAR ? `(under the bar of ${QUALITY_BAR})` : "(a must-pass check failed)"}`,
          ...q.checks.map((c) => `- ${c.ok ? "OK" : "Not OK"}: ${c.name}${c.must ? " (must pass)" : ""}, ${c.detail}`),
          "",
        ] : []),
        ...(last.voice_only ? ["A voice-only copy is ready too: add a trending sound to it inside TikTok or Instagram, where the sound is licensed.", ""] : []),
        ...(posts.length ? ["## Post drafts (not posted)", ...posts, ""] : []),
        "## Script",
        ...last.script.flatMap((s, i) => [`### ${i + 1}. ${s.heading}`, ...s.bullets.map((x) => `- ${x}`), "", `> ${s.narration}`, ""]),
        "## Made with",
        ...MEDIA_LICENCES.map((l) => `- ${l}`),
        ...(last.pictures ? [`- ${PICTURE_LICENCE} (${last.pictures} of ${last.script.length} scenes)`] : []),
        ...(last.music ? [`- ${MUSIC_LICENCE} (${last.music})`] : []),
        ...(last.footage_clips ? [`- ${FOOTAGE_LICENCE} (${last.footage_clips} clips; makers listed in credits.json)`] : []),
        ...(last.charts ? [`- ${MANIM_LICENCE} (${last.charts} chart scene${last.charts === 1 ? "" : "s"})`] : []),
      ].join("\n");
      const row = await withTransaction(db, async (tx) => {
        const v = await tx.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_reports WHERE task_id = $1", [id]);
        const r = await tx.query(
          "INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, $2, $3, $4, $5) RETURNING id, version, checks",
          [id, v.rows[0]!.n, agentId, body, JSON.stringify(checks)],
        );
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "report.submit", targetType: "task", targetId: id, args: { version: v.rows[0]!.n, kind: "media", render: last.version, ok: last.ok }, outcome: "succeeded" });
        return r.rows[0];
      });
      return reply.code(201).send(row);
    });
  };
}

/** One own-script video at a time (each takes minutes on the PC); tests can wait for the background work. */
let ownBusy = false;
export const ownRenders = new Set<Promise<void>>();

/** Whether a video is being made in this program right now (one at a time on this PC). */
export const makingVideo = () => ownBusy;

const nameOf = (c: MotionCharacter) => (c === "rex" ? "Rex" : "Koda");
/** Rex and Koda take turns: whoever didn't tell the last planned channel video, or else the last studio video. */
async function nextInTurn(db: Db): Promise<MotionCharacter> {
  const last = (await db.query<{ voice: string }>(
    `SELECT voice FROM (
       (SELECT r.voice, 1 AS first FROM channel_posts p JOIN task_media_renders r USING (task_id, version) WHERE p.state = 'queued' ORDER BY p.goes_at DESC LIMIT 1)
       UNION ALL
       (SELECT r.voice, 2 FROM task_media_renders r JOIN tasks t ON t.id = r.task_id WHERE t.inputs->>'studio' = 'true' AND r.ok ORDER BY r.created_at DESC, r.version DESC LIMIT 1)
     ) x ORDER BY first LIMIT 1`)).rows[0]?.voice;
  return last === "rex" ? "koda" : "rex";
}

/** Starts the Rex and Koda studio, for the owner's button and for the channel desk ("system"). Answers at once; the video follows. */
export async function startStudio(
  { config, db, mediaDir, writer, motion }: Pick<AppDeps, "config" | "db" | "mediaDir" | "writer" | "motion">, by: { type: "owner" | "system"; id: string }, b: z.infer<typeof StudioBody>, onError: (e: unknown) => void,
): Promise<{ ok: true; taskId: string } | { ok: false; code: number; error: string; detail: string }> {
  const actor = { actorType: by.type, actorId: by.type === "owner" ? by.id : null };
  if (!motion.enabled) return { ok: false, code: 424, error: "studio_off", detail: "The Rex and Koda studio is not set up on this PC. Set STUDIO_PYTHON in .env to ComfyUI's python.exe." };
  if (b.topic && !writer.enabled) return { ok: false, code: 424, error: "writer_off", detail: "No local scriptwriter is set up (Ollama). Write the script yourself for now." };
  const stop = await readStop(db, config.STOP_FILE);
  if (stop.globalStop || stop.stopFile) return { ok: false, code: 423, error: "emergency_stop", detail: "The emergency stop is on." };
  const dept = (await db.query<{ id: string; agent_id: string | null }>(
    `SELECT d.id, (SELECT a.id FROM agents a WHERE a.department_id = d.id AND a.status <> 'retired'
                    ORDER BY (a.role = 'specialist') DESC, a.created_at LIMIT 1) AS agent_id
       FROM departments d WHERE d.name = 'Video and Media'`,
  )).rows[0];
  if (!dept) return { ok: false, code: 404, error: "no_media_department", detail: "There is no Video and Media department." };
  if (!dept.agent_id) return { ok: false, code: 409, error: "no_media_agent", detail: "Video and Media has no agent yet; run agents:setup once." };
  if (ownBusy) return { ok: false, code: 409, error: "already_making_a_video", detail: "A video is still being made on this PC. One at a time: wait for it to finish." };
  const title = (b.title ?? b.topic!).slice(0, 200);
  const who = b.who ?? await nextInTurn(db);
  const name = nameOf(who);
  const taskId = await withTransaction(db, async (tx) => {
    const t = await tx.query<{ id: string }>(
      `INSERT INTO tasks (title, purpose, requested_by, department_id, status, reviewer_outcome, inputs, status_note)
       VALUES ($1, $2, $3, $4, 'completed', $5, $6, $7) RETURNING id`,
      [title, b.topic ? `A video about "${b.topic}", told by ${name}. The free model on this PC writes the script; the studio on this PC makes the video.` : by.type === "system" ? `A ready script for the channel, told by ${name}. Made by the studio on this PC without a paid model call.` : `Your script, told by ${name}. Made by the studio on this PC without a paid model call.`, `${by.type}:${by.id}`, dept.id,
        JSON.stringify({ verdict: b.topic ? "own_topic" : "own_script", notes: "Made by the Rex and Koda studio on this PC. No agent or Auditor was involved." }),
        JSON.stringify({ ownScript: true, studio: true, ...(by.type === "system" ? { channel: true } : {}), ...(b.topic ? { topic: b.topic } : {}) }), b.topic ? "Writing the script" : "Starting the studio"],
    );
    const id = t.rows[0]!.id;
    await recordAudit(tx, { ...actor, action: "task.create", targetType: "task", targetId: id, args: { title, via: by.type === "system" ? "channel" : "media.studio", scenes: b.scenes?.length ?? 0 }, outcome: "succeeded" });
    return id;
  });
  const note = (n: string) => db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1", [taskId, n.slice(0, 200)]).then(() => undefined);
  ownBusy = true;
  const done = (async () => {
    try {
      let t = title; let scenes = b.scenes ?? []; let mood = "default";
      if (b.topic) {
        const opening = await nextOpening(db);
        const w = await writer.write(b.topic, b.notes, undefined, opening?.words);
        t = w.title; scenes = w.scenes.map((s) => ({ heading: s.heading, narration: s.narration })); mood = w.music === "calm" || w.music === "tense" ? w.music : "default";
        await db.query("UPDATE tasks SET title = $2, updated_at = now() WHERE id = $1", [taskId, t.slice(0, 200)]);
        await recordAudit(db, { ...actor, action: "media.script_written", targetType: "task", targetId: taskId, args: { writer: "local", scenes: scenes.length, ...(opening ? { opening: opening.key } : {}) }, outcome: "succeeded" });
      }
      const lines = scenes.map((s) => ({ heading: cleanScene({ heading: s.heading, narration: s.narration }).heading, narration: s.narration }));
      const script = motionScript(t, lines, mood, who);
      const file = (t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "video");
      const started = Date.now();
      const out = await motion.make(path.join(mediaDir, "studio", taskId), file, who, script, note);
      const src = out.videos[who];
      const data = src && existsSync(src) ? readFileSync(src) : null;
      const durationMs = data ? mp4Ms(data) : 0;
      const dir = mediaDirFor(mediaDir, taskId, 1);
      mkdirSync(dir, { recursive: true });
      if (data) writeFileSync(path.join(dir, "video.mp4"), data);
      writeFileSync(path.join(dir, "look.txt"), who);
      await db.query(
        `INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, bytes, file_sha256, output_tail, runtime_ms, duration_ms, format)
         VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'vertical')`,
        [taskId, dept.agent_id, `${t.slice(0, 190)} (${name})`, JSON.stringify(script.scenes), who, createHash("sha256").update(JSON.stringify(script)).digest("hex"), Boolean(data), data?.length ?? 0,
          data ? createHash("sha256").update(data).digest("hex") : null, data ? "" : out.log.slice(-4000), Date.now() - started, durationMs],
      );
      // Lets the results say later which openings and lengths work.
      if (durationMs) await tagRender(db, taskId, 1, lines[0]?.heading ?? "", durationMs);
      await recordAudit(db, { ...actor, action: "media.render", targetType: "task", targetId: taskId, args: { studio: true, who, scenes: scenes.length }, outcome: data ? "succeeded" : "failed" });
      await note(data ? `The video is ready, told by ${name}` : `The studio failed: ${out.log.split("\n").filter(Boolean).slice(-2).join(" ").slice(-180)}`);
    } catch (e) {
      onError(e);
      await note(`The studio failed: ${(e as Error).message.slice(0, 180)}`).catch(() => undefined);
    } finally { ownBusy = false; }
  })();
  ownRenders.add(done);
  void done.finally(() => ownRenders.delete(done));
  return { ok: true, taskId };
}

export function ownerMediaRoutes(deps: AppDeps): FastifyPluginAsync {
  const { config, db, mediaDir, voice, renderer, footage, music, writer, studio, motion } = deps;
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/media/style-guide", async () => {
      const current = await styleGuide(db);
      const pending = await db.query<{ task_id: string; title: string; status: string }>(
        "SELECT g.task_id, t.title, t.status FROM media_style_guides g JOIN tasks t ON t.id = g.task_id ORDER BY g.created_at DESC LIMIT 1",
      );
      return { current: current ? { taskId: current.taskId, title: current.title } : null, latest: pending.rows[0] ?? null };
    });

    // Use an approved report as the Producer's style guide.
    app.post("/media/style-guide", async (req, reply) => {
      const { taskId } = z.object({ taskId: z.string().uuid() }).parse(req.body);
      const t = await db.query<{ status: string }>("SELECT status FROM tasks WHERE id = $1", [taskId]);
      if (!t.rows[0]) return reply.code(404).send({ error: "task_not_found" });
      const rep = await db.query("SELECT 1 FROM task_reports WHERE task_id = $1", [taskId]);
      if (!rep.rowCount || !["approved", "completed"].includes(t.rows[0].status)) return reply.code(409).send({ error: "needs_approved_report" });
      await db.query("INSERT INTO media_style_guides (task_id, set_by) VALUES ($1, $2)", [taskId, `owner:${owner(req)}`]);
      await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "media.style_guide", targetType: "task", targetId: taskId, args: {}, outcome: "succeeded" });
      return { ok: true };
    });

    // Ask Research and Strategy for a viral-video style guide; it becomes the guide once the Auditor approves it.
    app.post("/media/style-guide/research", async (req, reply) => {
      const out = await withTransaction(db, async (tx) => {
        const d = await tx.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Research and Strategy'");
        if (!d.rows[0]) return null;
        const t = await tx.query<{ id: string }>(
          "INSERT INTO tasks (title, purpose, acceptance_criteria, requested_by, department_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
          [STYLE_RESEARCH.title, STYLE_RESEARCH.purpose, STYLE_RESEARCH.acceptance, `owner:${owner(req)}`, d.rows[0].id],
        );
        const id = t.rows[0]!.id;
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "task.create", targetType: "task", targetId: id, args: { title: STYLE_RESEARCH.title, via: "media.style_guide" }, outcome: "succeeded" });
        await tx.query("INSERT INTO media_style_guides (task_id, set_by) VALUES ($1, $2)", [id, `owner:${owner(req)}`]);
        const ready = await transitionTask(tx, config.STOP_FILE, id, "ready", { kind: "owner" }, { actorType: "owner", actorId: owner(req) });
        const worker = await tx.query<{ id: string }>("SELECT id FROM agents WHERE department_id = $1 AND status = 'active' AND role = 'specialist' ORDER BY created_at LIMIT 1", [d.rows[0].id]);
        let assigned = false;
        if (ready.ok && worker.rows[0]) {
          await tx.query("UPDATE tasks SET assignees = $2 WHERE id = $1", [id, [worker.rows[0].id]]);
          assigned = (await transitionTask(tx, config.STOP_FILE, id, "assigned", { kind: "owner" }, { actorType: "owner", actorId: owner(req) })).ok;
        }
        return { taskId: id, assigned };
      });
      if (!out) return reply.code(404).send({ error: "no_research_department" });
      return reply.code(201).send(out);
    });

    app.get("/tasks/:id/media", async (req) => {
      const { id } = Uuid.parse(req.params);
      const r = await db.query<RenderRow>("SELECT version, title, voice, format, theme, ok, duration_ms, bytes, script, created_at, music, pictures, charts, rerender_of, footage_clips, quality_score, quality, voice_only FROM task_media_renders WHERE task_id = $1 ORDER BY version DESC", [id]);
      const pics = scenePictures(mediaDir, id, r.rows[0]?.script.length ?? 0).filter(Boolean).length;
      return r.rows.map((row, i) => (i === 0 ? { ...row, picturesReady: pics } : row));
    });

    // What the free pictures and music setup has on this PC.
    app.get("/media/library", async () => {
      const tracks = musicLibrary(mediaDir);
      return {
        moods: MOODS.map((m) => ({ mood: m, tracks: tracks.filter((t) => t.mood === m).length })),
        voices: VOICES,
        musicFolder: path.join(mediaDir, "music"),
        picturesFolder: path.join(mediaDir, "pictures"),
      };
    });

    // The job file for the Kaggle pictures notebook: one picture prompt per scene of this version.
    app.get("/tasks/:id/media/:version/pictures-job", async (req, reply) => {
      const { id, version } = Version.parse(req.params);
      const row = (await db.query<RenderRow>("SELECT title, format, script FROM task_media_renders WHERE task_id = $1 AND version = $2", [id, version])).rows[0];
      if (!row) return reply.code(404).send({ error: "no_render" });
      return reply.header("content-type", "application/json; charset=utf-8")
        .header("content-disposition", `attachment; filename="rowjow-pictures-${id.slice(0, 8)}.json"`)
        .send(JSON.stringify(pictureJob(id, row.title, row.format, row.script), null, 1));
    });

    // Render the same script again, now with the pictures and music on this PC. No model call;
    // the voice and FFmpeg run on the PC as before. Not while the Producer is still working on it.
    app.post("/tasks/:id/media/:version/rerender", async (req, reply) => {
      const { id, version } = Version.parse(req.params);
      const { music: asked } = z.object({ music: z.enum(MUSIC_CHOICES as unknown as [MusicChoice, ...MusicChoice[]]).optional() }).parse(req.body ?? {});
      if (!voice.enabled || !renderer.enabled) return reply.code(424).send({ error: "media_off", detail: "Video and Media is switched off (MEDIA=off)." });
      const stop = await readStop(db, config.STOP_FILE);
      if (stop.globalStop || stop.stopFile) return reply.code(423).send({ error: "emergency_stop", detail: "The emergency stop is on." });
      const task = (await db.query<{ status: string }>("SELECT status FROM tasks WHERE id = $1", [id])).rows[0];
      if (!task) return reply.code(404).send({ error: "task_not_found" });
      if (["assigned", "in_progress"].includes(task.status)) return reply.code(409).send({ error: "producer_working", detail: "The Producer is still working on this task." });
      const row = (await db.query<RenderRow>("SELECT * FROM task_media_renders WHERE task_id = $1 AND version = $2", [id, version])).rows[0];
      if (!row) return reply.code(404).send({ error: "no_render" });
      const mood = asked ?? (row.music ? (row.music.split(":")[0] as MusicChoice) : (MOODS.find((m) => musicLibrary(mediaDir).some((t) => t.mood === m)) ?? "none"));
      const out = await renderVersion({ db, voice, renderer, mediaDir, footage, music, studio }, {
        taskId: id, agentId: row.agent_id, title: row.title, voice: row.voice as VoiceName, format: row.format,
        theme: (THEME_NAMES as string[]).includes(row.theme) ? row.theme as ThemeName : "night", scenes: row.script, music: mood, rerenderOf: version,
        look: lookOf(mediaDirFor(mediaDir, id, version)),
      }, async () => undefined);
      if (out.voiceDown) return reply.code(424).send({ error: "voice_unavailable", detail: out.voiceDown });
      await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "media.render", targetType: "task", targetId: id, args: { version: out.version, rerenderOf: version, music: out.music, pictures: out.pictures, durationMs: out.durationMs }, outcome: out.ok ? "succeeded" : "failed" });
      const { voiceDown: _, ...shown } = out;
      return reply.code(201).send(shown);
    });

    // A video from the owner's own script: a new Video and Media task, rendered at once. No model call and
    // no Townhall item (it has no report), so it costs nothing but the PC's time. Nothing is posted.
    /**
     * Starts a video the owner asked for: from their own script, or from only a topic (the local
     * scriptwriter writes it first). Answers at once; the video is made in the background, one at a time.
     */
    async function startVideo(reply: FastifyReply, ownerId: string, b: z.infer<typeof OwnScriptBody>, topic: { topic: string; notes: string } | null) {
      if (!voice.enabled || !renderer.enabled) return reply.code(424).send({ error: "media_off", detail: "Video and Media is switched off (MEDIA=off)." });
      const stop = await readStop(db, config.STOP_FILE);
      if (stop.globalStop || stop.stopFile) return reply.code(423).send({ error: "emergency_stop", detail: "The emergency stop is on." });
      // Renders are filed under an agent of the department; the Producer if there is one.
      const dept = (await db.query<{ id: string; agent_id: string | null }>(
        `SELECT d.id, (SELECT a.id FROM agents a WHERE a.department_id = d.id AND a.status <> 'retired'
                        ORDER BY (a.role = 'specialist') DESC, a.created_at LIMIT 1) AS agent_id
           FROM departments d WHERE d.name = 'Video and Media'`,
      )).rows[0];
      if (!dept) return reply.code(404).send({ error: "no_media_department" });
      if (!dept.agent_id) return reply.code(409).send({ error: "no_media_agent", detail: "Video and Media has no agent yet; run agents:setup once." });
      if (ownBusy) return reply.code(409).send({ error: "already_making_a_video", detail: "A video from your own script is still being made. Wait for it to finish (about 3 minutes)." });
      const taskId = await withTransaction(db, async (tx) => {
        const t = await tx.query<{ id: string }>(
          `INSERT INTO tasks (title, purpose, requested_by, department_id, status, reviewer_outcome, inputs, status_note)
           VALUES ($1, $2, $3, $4, 'completed', $5, $6, $7) RETURNING id`,
          [b.title, topic ? `A video about "${topic.topic}". The script is written by the free model on this PC, then animated by the Town.` : "A video from your own script. Made by the Town without a model call.", `owner:${ownerId}`, dept.id,
            JSON.stringify(topic ? { verdict: "own_topic", notes: "You gave the topic; the free local scriptwriter wrote the script. No agent or Auditor was involved." } : { verdict: "own_script", notes: "You wrote this script yourself, so no agent or Auditor was involved." }),
            JSON.stringify(topic ? { ownScript: true, topic: topic.topic } : { ownScript: true }), topic ? "Writing the script" : "Making the video"],
        );
        const id = t.rows[0]!.id;
        await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "task.create", targetType: "task", targetId: id, args: { title: b.title, via: topic ? "media.topic" : "media.own_script", scenes: b.scenes.length }, outcome: "succeeded" });
        return id;
      });
      // "auto" prefers energy: a short wants drive, not a calm bed.
      const ENERGY: MusicChoice[] = ["upbeat", "cinematic", "tense", "inspiring", "playful", "calm"];
      let mood = (b.music === "auto" ? (music.enabled ? "upbeat" : (ENERGY.find((m) => musicLibrary(mediaDir).some((t) => t.mood === m)) ?? "none")) : b.music) as MusicChoice;
      // The render takes minutes, so answer at once and make the video in the background, one at a time.
      ownBusy = true;
      const done = (async () => {
        try {
          if (topic) {
            const w = await writer.write(topic.topic, topic.notes);
            b = { ...b, title: w.title, scenes: w.scenes.map((s) => ({ ...s, bullets: [] })) };
            if (b.music === "auto" && music.enabled) mood = w.music;
            await db.query("UPDATE tasks SET title = $2, status_note = 'Making the video', updated_at = now() WHERE id = $1", [taskId, b.title.slice(0, 200)]);
            await recordAudit(db, { actorType: "owner", actorId: ownerId, action: "media.script_written", targetType: "task", targetId: taskId, args: { writer: "local", scenes: b.scenes.length }, outcome: "succeeded" });
          }
          const out = await renderVersion({ db, voice, renderer, mediaDir, footage, music, studio }, {
            taskId, agentId: dept.agent_id!, title: b.title, voice: b.voice, format: b.format, theme: b.theme, scenes: b.scenes, music: mood, rerenderOf: null, look: b.look,
          }, async (step) => { await db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1", [taskId, step.slice(0, 200)]); });
          await recordAudit(db, { actorType: "owner", actorId: ownerId, action: "media.render", targetType: "task", targetId: taskId, args: { version: out.version, ownScript: true, format: b.format, scenes: b.scenes.length, music: out.music, footageClips: out.footageClips, durationMs: out.durationMs, ...(out.voiceDown ? { error: "voice_unavailable" } : {}) }, outcome: out.ok ? "succeeded" : "failed" });
          await db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1", [taskId, out.ok ? "" : `The video failed: ${(out.voiceDown ?? out.output).slice(-180)}`]);
        } catch (e) {
          app.log.error(e, "owner video failed");
          await db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1", [taskId, `The video failed: ${(e as Error).message.slice(0, 180)}`]).catch(() => undefined);
        } finally { ownBusy = false; }
      })();
      ownRenders.add(done);
      void done.finally(() => ownRenders.delete(done));
      return reply.code(202).send({ taskId, started: true });
    }

    app.post("/media/own-script", async (req, reply) => startVideo(reply, owner(req), OwnScriptBody.parse(req.body), null));

    // Only a topic: the free scriptwriter on this PC writes a catchy script, then the Town animates it.
    app.post("/media/topic", async (req, reply) => {
      const t = TopicBody.parse(req.body);
      if (!writer.enabled) return reply.code(424).send({ error: "writer_off", detail: "No local scriptwriter is set up (Ollama). Write the script yourself for now." });
      const b = OwnScriptBody.parse({ title: t.topic.slice(0, 200), voice: t.voice, look: t.look, music: t.music, scenes: [{ heading: t.topic.slice(0, 120), narration: "Written by the local scriptwriter." }] });
      return startVideo(reply, owner(req), b, { topic: t.topic, notes: t.notes });
    });

    // The motion studio: one video per script, told by Rex or Koda in turn, made on this PC by the local models (sandbox/motion).
    app.post("/media/studio", async (req, reply) => {
      const r = await startStudio(deps, { type: "owner", id: owner(req) }, StudioBody.parse(req.body), (e) => app.log.error(e, "studio video failed"));
      return r.ok ? reply.code(202).send({ taskId: r.taskId, started: true }) : reply.code(r.code).send({ error: r.error, detail: r.detail });
    });

    app.get("/media/studio/:id", async (req, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const task = (await db.query<{ inputs: Record<string, unknown> | null }>("SELECT inputs FROM tasks WHERE id = $1", [id])).rows[0];
      if (!task?.inputs?.studio) return reply.code(404).send({ error: "no_studio_video" });
      return { pick: (task.inputs.studioPick as string | undefined) ?? null };
    });

    // joe's pick between the two versions of an older video: kept on the task, in the audit trail and in reference/choices.jsonl.
    app.post("/media/studio/:id/pick", async (req, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const b = PickBody.parse(req.body);
      const task = (await db.query<{ title: string; inputs: Record<string, unknown> | null }>("SELECT title, inputs FROM tasks WHERE id = $1", [id])).rows[0];
      if (!task || !task.inputs?.studio) return reply.code(404).send({ error: "no_studio_video" });
      await db.query("UPDATE tasks SET inputs = inputs || $2::jsonb, updated_at = now() WHERE id = $1", [id, JSON.stringify({ studioPick: b.who })]);
      await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "media.studio_pick", targetType: "task", targetId: id, args: { who: b.who }, outcome: "succeeded" });
      motion.remember({ script: task.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40), title: task.title, chosen: b.who, words: b.words });
      return { picked: b.who };
    });

    // The video itself, with byte ranges so the browser can seek.
    app.get("/tasks/:id/media/:version/video", async (req, reply) => {
      const { id, version } = Version.parse(req.params);
      const row = (await db.query<{ ok: boolean }>("SELECT ok FROM task_media_renders WHERE task_id = $1 AND version = $2", [id, version])).rows[0];
      // ?variant=voice_only: the same video with the voice only, to add a trending sound inside TikTok or Instagram.
      const voiceOnly = (req.query as { variant?: string }).variant === "voice_only";
      const file = path.join(mediaDirFor(mediaDir, id, version), voiceOnly ? "video_voice_only.mp4" : "video.mp4");
      if (!row?.ok || !existsSync(file)) return reply.code(404).send({ error: "no_video" });
      const size = statSync(file).size;
      reply.header("accept-ranges", "bytes").header("content-type", "video/mp4").header("cache-control", "private, no-store");
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
      if (m && (m[1] || m[2])) {
        const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start >= size || start > end) return reply.code(416).header("content-range", `bytes */${size}`).send();
        return reply.code(206).header("content-range", `bytes ${start}-${end}/${size}`).header("content-length", end - start + 1).send(createReadStream(file, { start, end }));
      }
      if ((req.query as { download?: string }).download) reply.header("content-disposition", `attachment; filename="rowjow-video-${id.slice(0, 8)}-v${version}${voiceOnly ? "-voice-only" : ""}.mp4"`);
      return reply.header("content-length", size).send(createReadStream(file));
    });

    app.get("/tasks/:id/media/:version/captions", async (req, reply) => {
      const { id, version } = Version.parse(req.params);
      const file = path.join(mediaDirFor(mediaDir, id, version), "captions.srt");
      if (!existsSync(file)) return reply.code(404).send({ error: "no_captions" });
      return reply.header("content-type", "text/plain; charset=utf-8").header("content-disposition", `attachment; filename="rowjow-video-${id.slice(0, 8)}-v${version}.srt"`).send(readFileSync(file, "utf8"));
    });
  };
}
