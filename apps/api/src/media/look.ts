import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FORMATS, type FormatName, type Scene } from "./render.js";

/**
 * Pictures and music for Video and Media, made with free open models on
 * Kaggle's free GPU (the owner's GTX 960 is too small) and dropped into the
 * videos folder on the owner's PC:
 *
 *   videos/pictures/<task id>/scene_<n>.png   one picture per scene (FLUX.2 klein 4B, Apache-2.0)
 *   videos/music/<mood>_<anything>.wav        a small library of music beds (ACE-Step 1.5, MIT)
 *
 * The Town only reads files from these two folders, checks they really are
 * pictures or audio, and copies them into a render job. Nothing here calls a
 * model or the network.
 */

/** Music moods the Producer can ask for. A library track's file name starts with its mood. */
export const MOODS = ["calm", "upbeat", "inspiring", "tense", "playful", "cinematic"] as const;
export type Mood = (typeof MOODS)[number];
export const MUSIC_CHOICES = [...MOODS, "none"] as const;
export type MusicChoice = (typeof MUSIC_CHOICES)[number];

const AUDIO = /\.(wav|mp3|flac|ogg|m4a)$/i;
const PICTURE = /\.(png|jpe?g|webp)$/i;
const MAX_PICTURE = 25 * 1_048_576;
const MAX_TRACK = 60 * 1_048_576;

export const PICTURE_LICENCE = "Scene pictures: FLUX.2 klein 4B (Apache-2.0), made on Kaggle";
export const MUSIC_LICENCE = "Music: ACE-Step 1.5 (MIT), made on Kaggle";

export const musicDir = (mediaDir: string) => path.join(mediaDir, "music");
export const picturesDir = (mediaDir: string, taskId: string) => path.join(mediaDir, "pictures", z.string().uuid().parse(taskId));

function head(file: string, n = 16): Buffer {
  const fd = openSync(file, "r");
  try {
    const b = Buffer.alloc(n);
    const got = readSync(fd, b, 0, n, 0);
    return b.subarray(0, got);
  } finally { closeSync(fd); }
}

/** "png", "jpg" or "webp" for a real picture file, judged by its first bytes, not its name; otherwise null. */
export function pictureType(file: string): "png" | "jpg" | "webp" | null {
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size < 64 || st.size > MAX_PICTURE) return null;
    const b = head(file, 12);
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
    if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "webp";
    return null;
  } catch { return null; }
}

/** True for WAV, FLAC, OGG, MP3 or M4A files, by their first bytes. */
export function isAudio(file: string): boolean {
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size < 128 || st.size > MAX_TRACK) return false;
    const b = head(file, 12);
    const a4 = b.toString("ascii", 0, 4);
    return (a4 === "RIFF" && b.toString("ascii", 8, 12) === "WAVE") || a4 === "fLaC" || a4 === "OggS" || b.toString("ascii", 0, 3) === "ID3"
      || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) || b.toString("ascii", 4, 8) === "ftyp";
  } catch { return false; }
}

export interface Track {
  file: string; mood: Mood; name: string;
  /** Beat times in seconds, from <track>.json beside it (librosa, written by the music notebook). */
  beats?: number[];
}

/** Beat times from a track's note file, if the notebook wrote one; checked to be sane numbers. */
export function trackBeats(file: string): number[] | undefined {
  try {
    const j = JSON.parse(readFileSync(file.replace(AUDIO, ".json"), "utf8")) as { beats?: unknown };
    const b = Array.isArray(j.beats) ? j.beats.filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x < 3600).slice(0, 5000) : [];
    return b.length >= 4 ? b : undefined;
  } catch { return undefined; }
}

/** The music library: every usable track whose name starts with a mood. */
export function musicLibrary(mediaDir: string): Track[] {
  const dir = musicDir(mediaDir);
  if (!existsSync(dir)) return [];
  const out: Track[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!AUDIO.test(name)) continue;
    const mood = MOODS.find((m) => name.toLowerCase() === `${m}${path.extname(name).toLowerCase()}` || new RegExp(`^${m}[-_ .]`, "i").test(name));
    const file = path.join(dir, name);
    if (mood && isAudio(file)) {
      const beats = trackBeats(file);
      out.push({ file, mood, name, ...(beats ? { beats } : {}) });
    }
  }
  return out;
}

/** One track for this mood, the same one every time for the same task, or null if the library has none. */
export function pickTrack(mediaDir: string, mood: MusicChoice, seed: string): Track | null {
  if (mood === "none") return null;
  const tracks = musicLibrary(mediaDir).filter((t) => t.mood === mood);
  if (!tracks.length) return null;
  const n = createHash("sha256").update(seed).digest().readUInt32BE(0);
  return tracks[n % tracks.length]!;
}

/** The picture for each scene (1-based files scene_<n>.<ext>), or null where there is none. */
export function scenePictures(mediaDir: string, taskId: string, count: number): Array<string | null> {
  const dir = picturesDir(mediaDir, taskId);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return Array.from({ length: count }, (_, i) => {
    const name = names.filter((x) => PICTURE.test(x) && new RegExp(`^scene_0*${i + 1}\\.`, "i").test(x)).sort()[0];
    const file = name ? path.join(dir, name) : null;
    return file && pictureType(file) ? file : null;
  });
}

/**
 * Copies the pictures and the music track into a render job folder under
 * fixed names (scene_<n>.png|jpg|webp, music.audio), so the render script
 * never contains a file name the Town did not choose.
 */
export function stageLook(jobDir: string, pictures: Array<string | null>, track: Track | null): { pictures: number; music: string | null } {
  let n = 0;
  pictures.forEach((p, i) => {
    const type = p ? pictureType(p) : null;
    if (!p || !type) return;
    copyFileSync(p, path.join(jobDir, `scene_${i + 1}.${type}`));
    n++;
  });
  if (track) copyFileSync(track.file, path.join(jobDir, "music.audio"));
  if (track?.beats) writeFileSync(path.join(jobDir, "beats.json"), JSON.stringify({ beats: track.beats }));
  return { pictures: n, music: track ? `${track.mood}: ${track.name}` : null };
}

/** Generation size for each format: a multiple of 16, about one megapixel, scaled up to the frame by FFmpeg. */
export const PICTURE_SIZE: Record<FormatName, { width: number; height: number }> = {
  vertical: { width: 768, height: 1344 },
  landscape: { width: 1344, height: 768 },
};

/** Added to every picture prompt: a clean background for big captions, no text the model would misspell. */
export const PICTURE_STYLE = "cinematic, high detail, soft natural light, clean composition with calm empty space in the middle for captions, no text, no letters, no logos, no watermark";

/** Cleans a scene's picture description before it leaves the Town in a job file. */
export function cleanVisual(s: string | undefined): string {
  return (s ?? "").replace(/https?:\/\/\S+/g, "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);
}

export interface PictureJob {
  kind: "rowjow-pictures";
  version: 1;
  taskId: string;
  title: string;
  format: FormatName;
  width: number;
  height: number;
  frame: { width: number; height: number };
  style: string;
  scenes: Array<{ n: number; prompt: string; seed: number }>;
}

/** The job file the owner uploads to the Kaggle pictures notebook. */
export function pictureJob(taskId: string, title: string, format: FormatName, scenes: Scene[]): PictureJob {
  const size = PICTURE_SIZE[format] ?? PICTURE_SIZE.vertical;
  const f = FORMATS[format] ?? FORMATS.vertical;
  return {
    kind: "rowjow-pictures",
    version: 1,
    taskId,
    title,
    format,
    ...size,
    frame: { width: f.w, height: f.h },
    style: PICTURE_STYLE,
    scenes: scenes.map((s, i) => ({
      n: i + 1,
      prompt: cleanVisual(s.visual) || cleanVisual(`${s.heading}. ${s.bullets.join(", ")}`),
      seed: createHash("sha256").update(`${taskId}/${i + 1}`).digest().readUInt32BE(0) % 2_147_483_647,
    })),
  };
}
