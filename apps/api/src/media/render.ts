import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runDocker, type CheckResult } from "../engineering/sandbox.js";
import { collectCharts, manimArgs, writeCharts, type Chart } from "./chart.js";
import { assCaptions, estimateWords, ff, gradientPng, groupWords, THEMES, type ThemeName, type Word } from "./style.js";
import { wavDurationMs } from "./voice.js";
import { EDIT_RULES, qualityGate, writeEditJob, type Quality } from "./edit.js";

/**
 * Renders a narrated slide video with FFmpeg in a locked-down container
 * (no network, no capabilities, read-only root; only the job folder is
 * writable). The Town writes every input file itself (slide text, captions,
 * the render script) from validated scene data, so nothing the model wrote
 * is ever run as a command.
 */

export interface Scene {
  heading: string; bullets: string[]; narration: string;
  /** What the scene's picture shows, for the Kaggle pictures notebook. Never drawn as text. */
  visual?: string;
  /** Numbers from the source to animate as a bar or line chart (Manim). */
  chart?: Chart;
  /** A few words to search real stock footage with, e.g. "trader watching screens night". */
  footage?: string;
}
export interface SceneTiming { index: number; durationMs: number }
export interface RenderResult extends CheckResult {
  durationMs: number; file: string; /** Scenes drawn as animated charts. */ charts?: number;
  /** Footage edits only: the quality gate's verdict, and the editing rules the video really has. */
  quality?: Quality; edits?: string[];
  /** The Remotion creator edit drew the picture (false: plain FFmpeg captions). */
  creatorEdit?: boolean;
}

export interface Renderer {
  readonly enabled: boolean;
  /** Renders scene_<n>.wav + text into video.mp4 inside jobDir. */
  render(jobDir: string, scenes: Scene[], format?: FormatName, theme?: ThemeName): Promise<RenderResult>;
  /** Stills (small PNGs) from a clip in jobDir, at these moments, to check what the video model did. */
  frames?(jobDir: string, clip: string, atMs: number[]): Promise<Buffer[]>;
}

/**
 * Two layouts. "vertical" is 9:16 for Instagram Reels, YouTube Shorts, TikTok
 * and X: text stays clear of the top bar, the right-hand buttons and the
 * bottom caption area those apps draw over the video. "landscape" is 16:9
 * for watching on a computer.
 */
export interface Layout {
  w: number; h: number;
  /** Background image size: larger than the frame so it can drift slowly. */
  bgW: number; bgH: number;
  titleWrap: number; titleLines: number; titleSize: number; titleY: number; titleStep: number;
  hookWrap: number; hookSize: number; hookY: number;
  bodyWrap: number; bodyLines: number; bodySize: number; bodyGap: number;
  brandY: number; brandSize: number; barH: number;
  capY: number; capSize: number; capWords: number;
  /** Old-style caption width (for the downloadable .srt). */
  capWrap: number;
}
export const FORMATS = {
  landscape: {
    w: 1280, h: 720, bgW: 1600, bgH: 900,
    titleWrap: 34, titleLines: 2, titleSize: 56, titleY: 80, titleStep: 68,
    hookWrap: 24, hookSize: 76, hookY: 200,
    bodyWrap: 48, bodyLines: 9, bodySize: 32, bodyGap: 36,
    brandY: 26, brandSize: 18, barH: 8,
    capY: 610, capSize: 48, capWords: 4, capWrap: 62,
  },
  vertical: {
    w: 1080, h: 1920, bgW: 1400, bgH: 2490,
    titleWrap: 16, titleLines: 3, titleSize: 92, titleY: 360, titleStep: 110,
    hookWrap: 13, hookSize: 116, hookY: 560,
    bodyWrap: 24, bodyLines: 9, bodySize: 58, bodyGap: 64,
    brandY: 250, brandSize: 30, barH: 12,
    capY: 1340, capSize: 88, capWords: 3, capWrap: 24,
  },
} satisfies Record<string, Layout>;
export type FormatName = keyof typeof FORMATS;
export const FORMAT_NAMES = Object.keys(FORMATS) as FormatName[];
const PAD_MS = 700; // a short pause after each scene's narration
/** Loudness for social video: about -14 LUFS, peaks under -1.5 dBTP (what YouTube, TikTok and Instagram normalise to). */
export const LOUDNESS = "loudnorm=I=-14:TP=-1.5:LRA=11";
/** Music sits well under the voice and dips further while someone speaks. */
const MUSIC_LEVEL = 0.22;

/**
 * Pause after each scene, chosen so the next scene starts on a beat of the
 * music (beat times in seconds from the track's start, found by librosa when
 * the library was made). The pause stays between 0.25 and 1.3 seconds; where
 * no beat fits, the usual pause is kept.
 */
export function beatPads(speechMs: number[], beats: number[], normal = PAD_MS): number[] {
  const ms = beats.map((b) => Math.round(b * 1000)).filter((b) => Number.isFinite(b) && b >= 0).sort((a, b) => a - b);
  let t = 0;
  return speechMs.map((sp) => {
    const end = t + sp;
    const next = ms.find((b) => b >= end + 250);
    const pad = next !== undefined && next - end <= 1300 ? next - end : normal;
    t = end + pad;
    return pad;
  });
}

/** A staged picture for scene n (scene_<n>.png|jpg|webp in the job folder), if there is one. */
export function stagedPicture(jobDir: string, n: number): string | null {
  for (const ext of ["png", "jpg", "webp"]) if (existsSync(path.join(jobDir, `scene_${n}.${ext}`))) return `scene_${n}.${ext}`;
  return null;
}

/**
 * The last step: music under the voice (ducked while the voice speaks, faded
 * in and out), then one loudness pass. Without music, only the loudness pass.
 * Every number in the filter comes from the Town.
 */
export function finalAudioGraph(totalSec: number, music: boolean): string {
  if (!music) return `[0:a]${LOUDNESS},aresample=48000[a]`;
  const t = Math.max(1, totalSec);
  const out = Math.max(0, t - 2.5).toFixed(3);
  return [
    `[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${t.toFixed(3)},volume=${MUSIC_LEVEL},afade=t=in:st=0:d=1.5,afade=t=out:st=${out}:d=2.5[m]`,
    `[0:a]aresample=48000,aformat=channel_layouts=stereo,asplit=2[v][key]`,
    `[m][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[duck]`,
    `[v][duck]amix=inputs=2:duration=first:normalize=0,${LOUDNESS},aresample=48000[a]`,
  ].join(";\n");
}
const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
const FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";

/** Greedy word wrap. Words longer than the width are split. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (let word of text.replace(/\s+/g, " ").trim().split(" ")) {
    while (word.length > width) {
      if (line) { out.push(line); line = ""; }
      out.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!word) continue;
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out;
}

/** Text drawn on screen is plain text from a file (drawtext expansion off), never part of a filter string. */
export function slideText(scene: Scene, f: Layout = FORMATS.landscape): { title: string[]; body: string[] } {
  const title = wrap(scene.heading, f.titleWrap).slice(0, f.titleLines);
  const body: string[] = [];
  for (const b of scene.bullets.slice(0, 5)) {
    const lines = wrap(b, f.bodyWrap);
    lines.forEach((l, i) => body.push(`${i === 0 ? "• " : "  "}${l}`));
  }
  return { title, body: body.slice(0, f.bodyLines) };
}

const ts = (ms: number) => {
  const h = Math.floor(ms / 3_600_000), m = Math.floor(ms / 60_000) % 60, s = Math.floor(ms / 1000) % 60, x = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(x).padStart(3, "0")}`;
};

/** Caption chunks for one scene, timed in proportion to their length across the narration. */
export function captions(narration: string, durationMs: number, offsetMs = 0, width = 62): Array<{ start: number; end: number; text: string }> {
  const chunks: string[] = [];
  for (const sentence of narration.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/)) {
    for (const l of wrap(sentence, width)) chunks.push(l);
  }
  // No lonely last word on screen: fold a very short tail into the chunk before it.
  for (let i = chunks.length - 1; i > 0; i--) {
    if (chunks[i]!.length < 12 && chunks[i - 1]!.length + chunks[i]!.length < width + 12 && !/[.!?]$/.test(chunks[i - 1]!)) {
      chunks[i - 1] = `${chunks[i - 1]} ${chunks[i]}`;
      chunks.splice(i, 1);
    }
  }
  const total = chunks.reduce((n, c) => n + c.length, 0) || 1;
  let t = 0;
  return chunks.map((text) => {
    const start = Math.round((t / total) * durationMs);
    t += text.length;
    return { start: offsetMs + start, end: offsetMs + Math.round((t / total) * durationMs), text };
  });
}

export function srt(cues: Array<{ start: number; end: number; text: string }>): string {
  return cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`).join("\n");
}

/** Appears at `at` seconds: fades in over 0.25 s while sliding up a little. */
const popIn = (at: number, y: number, rise = 36) =>
  `alpha='if(lt(t,${at}),0,min(1,(t-${at})/0.25))':y='${y}+${rise}*max(0,1-(t-${at})/0.3)'`;

/**
 * Writes the job's inputs (background, text files, word-by-word captions,
 * render script) next to the scene_<n>.wav files already in jobDir, and
 * returns the total length. A scene_<n>.words.json from the voice service,
 * when present, gives exact word timings; otherwise they are estimated.
 */
export function writeJob(jobDir: string, scenes: Scene[], format: FormatName = "landscape", themeName: ThemeName = "night"): { durationMs: number; timings: SceneTiming[]; allCaptions: string } {
  mkdirSync(jobDir, { recursive: true });
  const f: Layout = FORMATS[format];
  const theme = THEMES[themeName] ?? THEMES.night;
  writeFileSync(path.join(jobDir, "bg.png"), gradientPng(f.bgW, f.bgH, theme, scenes.length));
  writeFileSync(path.join(jobDir, "brand.txt"), "ROWJOW CITY");
  const timings: SceneTiming[] = [];
  const speech = scenes.map((_, i) => wavDurationMs(readFileSync(path.join(jobDir, `scene_${i + 1}.wav`))));
  let beats: number[] = [];
  try { beats = (JSON.parse(readFileSync(path.join(jobDir, "beats.json"), "utf8")) as { beats?: number[] }).beats ?? []; } catch { /* no beat map: even pauses */ }
  const pads = beats.length ? beatPads(speech, beats) : speech.map(() => PAD_MS);
  const total = speech.reduce((n, ms, i) => n + ms + pads[i]!, 0) / 1000;
  const lines = ["set -e", "cd /job"];
  const list: string[] = [];
  const all: Array<{ start: number; end: number; text: string }> = [];
  let offset = 0;
  scenes.forEach((scene, i) => {
    const n = i + 1;
    const dur = speech[i]! + pads[i]!;
    const chart = existsSync(path.join(jobDir, `scene_${n}_chart.mov`));
    timings.push({ index: n, durationMs: dur });
    const hook = i === 0 && scene.bullets.length === 0;
    const filters: string[] = [];
    const sec = (offset / 1000).toFixed(3);

    // Title: one centred line per text file, so every line is centred on its own.
    const title = wrap(scene.heading, hook ? f.hookWrap : f.titleWrap).slice(0, hook ? 4 : f.titleLines);
    const size = hook ? f.hookSize : f.titleSize;
    const step = Math.round(size * 1.2);
    const top = hook ? f.hookY : f.titleY;
    title.forEach((l, k) => {
      writeFileSync(path.join(jobDir, `scene_${n}_title_${k}.txt`), l);
      filters.push(`drawtext=fontfile=${FONT_BOLD}:textfile=scene_${n}_title_${k}.txt:expansion=none:fontcolor=${ff(k === 0 || !hook ? theme.text : theme.accent)}:fontsize=${size}:borderw=${Math.round(size / 18)}:bordercolor=0x000000@0.35:x=(w-text_w)/2:${popIn(0.05 + k * 0.08, top + k * step)}`);
    });

    // Points: each in a soft box, one after another while the voice talks.
    let y = top + title.length * step + f.bodyGap;
    const { body } = slideText(scene, f);
    const bullets = scene.bullets.slice(0, 5).map((b) => wrap(b, f.bodyWrap)).filter((x) => x.length);
    let used = 0;
    const speechSec = speech[i]! / 1000;
    bullets.forEach((bl, k) => {
      if (chart || used + bl.length > f.bodyLines) return; // a chart scene shows the chart instead of points
      used += bl.length;
      writeFileSync(path.join(jobDir, `scene_${n}_point_${k}.txt`), bl.join("\n"));
      const at = Math.min(0.5 + k * Math.max(0.6, (speechSec * 0.6) / Math.max(1, bullets.length)), Math.max(0.5, speechSec - 0.5));
      filters.push(`drawtext=fontfile=${FONT_BOLD}:textfile=scene_${n}_point_${k}.txt:expansion=none:fontcolor=${ff(theme.text)}:fontsize=${f.bodySize}:line_spacing=${Math.round(f.bodySize * 0.3)}:box=1:boxcolor=0x000000@0.38:boxborderw=${Math.round(f.bodySize * 0.5)}:x=(w-text_w)/2:${popIn(Number(at.toFixed(2)), y)}`);
      y += Math.round(bl.length * f.bodySize * 1.3 + f.bodySize * 1.3);
    });
    void body;

    filters.push(`drawtext=fontfile=${FONT_BOLD}:textfile=brand.txt:expansion=none:fontcolor=${ff(theme.muted)}:fontsize=${f.brandSize}:x=(w-text_w)/2:y=${f.brandY}`);

    // Word-by-word captions.
    let words: Word[];
    try { words = JSON.parse(readFileSync(path.join(jobDir, `scene_${n}.words.json`), "utf8")) as Word[]; } catch { words = estimateWords(scene.narration, speech[i]!); }
    words = words.map((w) => ({ word: w.word.replace(/[{}\\]/g, ""), start: w.start, end: w.end })).filter((w) => w.word);
    writeFileSync(path.join(jobDir, `scene_${n}.ass`), assCaptions(words, { w: f.w, h: f.h, x: Math.round(f.w / 2), y: f.capY, size: f.capSize, theme, groupSize: f.capWords, endMs: dur }));
    for (const g of groupWords(words, f.capWords)) all.push({ start: offset + g[0]!.start, end: offset + g.at(-1)!.end, text: g.map((w) => w.word).join(" ") });
    writeFileSync(path.join(jobDir, `scene_${n}.srt`), srt(captions(scene.narration, speech[i]!, 0, f.capWrap)));

    // Background drifts slowly (the scene's picture when there is one, slightly darkened so the
    // text stays readable); a progress bar runs across the top for the whole video.
    const pic = stagedPicture(jobDir, n);
    const cover = pic ? `scale=${f.bgW}:${f.bgH}:force_original_aspect_ratio=increase,crop=${f.bgW}:${f.bgH},eq=brightness=-0.06:saturation=1.08,drawbox=x=0:y=0:w=iw:h=ih:color=black@0.30:t=fill,` : "";
    const graph = [
      `[0:v]${cover}crop=${f.w}:${f.h}:x='(iw-ow)/2+(iw-ow)/2*sin((t+${sec})/5)':y='(ih-oh)/2+(ih-oh)/2*cos((t+${sec})/7)',setsar=1[bg]`,
      `[2:v]format=rgba[bar]`,
      `[bg][bar]overlay=x='-w+w*(t+${sec})/${total.toFixed(3)}':y=0[${chart ? "plain" : "base"}]`,
      ...(chart ? [`[3:v]tpad=stop_mode=clone:stop_duration=600,scale=${f.w}:${f.h},format=rgba[ch]`, `[plain][ch]overlay=0:0:format=auto[base]`] : []),
      `[base]${filters.join(",")},ass=scene_${n}.ass,fade=t=in:st=0:d=0.18,format=yuv420p[v]`,
      `[1:a]apad[a]`,
    ].join(";\n");
    writeFileSync(path.join(jobDir, `scene_${n}.graph`), graph);
    lines.push(
      `ffmpeg -nostdin -y -v error -loop 1 -framerate 30 -i ${pic ?? "bg.png"} -i scene_${n}.wav -f lavfi -i color=c=${ff(theme.accent)}:s=${f.w}x${f.barH}:r=30 ${chart ? `-i scene_${n}_chart.mov ` : ""}` +
      `-filter_complex_script scene_${n}.graph -map "[v]" -map "[a]" -t ${(dur / 1000).toFixed(3)} -r 30 -c:v libx264 -preset veryfast -crf 21 -c:a aac -b:a 160k -ar 48000 -ac 2 part_${n}.mp4`,
    );
    list.push(`file 'part_${n}.mp4'`);
    offset += dur;
  });
  writeFileSync(path.join(jobDir, "parts.txt"), `${list.join("\n")}\n`);
  writeFileSync(path.join(jobDir, "captions.srt"), srt(all));
  const music = existsSync(path.join(jobDir, "music.audio"));
  writeFileSync(path.join(jobDir, "final.graph"), finalAudioGraph(offset / 1000, music));
  lines.push(
    "ffmpeg -nostdin -y -v error -f concat -safe 0 -i parts.txt -c copy joined.mp4",
    `ffmpeg -nostdin -y -v error -i joined.mp4 ${music ? "-stream_loop -1 -i music.audio " : ""}-filter_complex_script final.graph -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 160k -ar 48000 -ac 2 -t ${(offset / 1000).toFixed(3)} -movflags +faststart video.mp4`,
    "rm -f part_*.mp4 joined.mp4",
    "echo rendered",
  );
  writeFileSync(path.join(jobDir, "render.sh"), `${lines.join("\n")}\n`);
  return { durationMs: offset, timings, allCaptions: srt(all) };
}

export class DockerRenderer implements Renderer {
  readonly enabled = true;
  constructor(private readonly image: string, private readonly stopFile: string, private readonly timeoutMs = 15 * 60_000, private readonly manimImage = "", private readonly editorImage = "") {}
  async frames(jobDir: string, clip: string, atMs: number[]): Promise<Buffer[]> {
    if (!/^[\w.-]+$/.test(clip)) throw new Error("Bad clip name");
    const user = typeof process.getuid === "function" && process.platform === "linux" ? ["--user", `${process.getuid()}:${process.getgid?.() ?? process.getuid()}`] : [];
    const out = atMs.map((_, i) => `check_${clip}_${i}.png`);
    const r = await runDocker([
      "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--memory", "1g", "--pids-limit", "128", "--read-only", "--tmpfs", "/tmp:rw,size=64m", "-e", "HOME=/tmp", ...user,
      "-v", `${path.resolve(jobDir)}:/job`, "-w", "/job", this.image, "sh", "-c",
      `set -e; ${atMs.map((ms, i) => `ffmpeg -nostdin -y -v error -ss ${(Math.max(0, ms) / 1000).toFixed(3)} -i ${clip} -frames:v 1 -pix_fmt rgb24 ${out[i]}`).join("; ")}`,
    ], `rowjow-frames-${Date.now()}`, this.stopFile, 60_000);
    try {
      if (r.exitCode !== 0) throw new Error(`No frames from ${clip}: ${r.output.slice(-200).trim()}`);
      return out.map((f) => readFileSync(path.join(jobDir, f)));
    } finally { for (const f of out) rmSync(path.join(jobDir, f), { force: true }); }
  }
  async render(jobDir: string, scenes: Scene[], format: FormatName = "landscape", theme: ThemeName = "night"): Promise<RenderResult> {
    // On Linux, run as the owner of the job folder so the container can write to it. Docker Desktop (Windows) maps this itself.
    const user = typeof process.getuid === "function" && process.platform === "linux" ? ["--user", `${process.getuid()}:${process.getgid?.() ?? process.getuid()}`] : [];
    // Charts first, in Manim's own container. If that fails, the scenes keep their picture and points instead.
    let chartNote = "";
    let charts = 0;
    const wanted = this.manimImage ? writeCharts(jobDir, scenes, FORMATS[format], THEMES[theme] ?? THEMES.night) : [];
    if (wanted.length) {
      const m = await runDocker([
        "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--memory", "2g", "--pids-limit", "256", "--read-only", "--tmpfs", "/tmp:rw,size=512m",
        "-e", "HOME=/tmp", "-e", "XDG_CACHE_HOME=/tmp/cache", "-e", "MPLCONFIGDIR=/tmp/mpl", "-e", "CHARTS=/job/charts.json", ...user,
        "-v", `${path.resolve(jobDir)}:/job`, "-w", "/job", this.manimImage, ...manimArgs(wanted),
      ], `rowjow-charts-${Date.now()}`, this.stopFile, this.timeoutMs);
      const got = m.exitCode === 0 ? collectCharts(jobDir, wanted) : [];
      charts = got.length;
      chartNote = got.length === wanted.length ? `charts: ${got.length}\n` : `charts: ${got.length} of ${wanted.length} drawn (${m.output.slice(-300).trim()})\n`;
    }
    // Real footage staged (footage.json): the fast-cut edit. Otherwise the slide video.
    const footage = existsSync(path.join(jobDir, "footage.json"));
    // The cartoon needs the editor to draw the mascot; without it, the slide video is made instead.
    const cartoon = !footage && !!this.editorImage && existsSync(path.join(jobDir, "cartoon.on"));
    const edit = footage || cartoon ? writeEditJob(jobDir, scenes, format, theme) : null;
    const job = edit ?? writeJob(jobDir, scenes, format, theme);
    const ffmpeg = (script: string) => runDocker([
      "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--memory", "2g", "--pids-limit", "256", "--read-only", "--tmpfs", "/tmp:rw,size=256m",
      "-e", "HOME=/tmp", "-e", "XDG_CACHE_HOME=/tmp/cache", ...user,
      "-v", `${path.resolve(jobDir)}:/job`, "-w", "/job", this.image, "sh", `/job/${script}`,
    ], `rowjow-media-${Date.now()}`, this.stopFile, this.timeoutMs);
    let r: CheckResult;
    let editor = false;
    if (edit && this.editorImage) {
      // The creator edit: FFmpeg cuts the shots and the voice, Remotion draws the picture, FFmpeg mixes and checks.
      const a = await ffmpeg("prep.sh");
      let notes = a.output;
      if (a.exitCode === 0) {
        const e = await runDocker([
          "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
          "--memory", "6g", "--shm-size", "1g", "--pids-limit", "1024", "--read-only", "--tmpfs", "/tmp:rw,size=1g",
          "-e", "HOME=/tmp", ...user,
          "-v", `${path.resolve(jobDir)}:/job`, "-w", "/app", this.editorImage, "node", "render.mjs", "/app/build", "/job",
        ], `rowjow-editor-${Date.now()}`, this.stopFile, this.timeoutMs);
        editor = e.exitCode === 0;
        notes += editor ? "creator edit: done\n" : `creator edit failed, plain captions used (${e.output.slice(-300).trim()})\n`;
        const pic = editor ? null : await ffmpeg("picture.sh");
        const b = pic && pic.exitCode !== 0 ? pic : await ffmpeg("finish.sh");
        r = { ...b, output: `${notes}${b.output}`, runtimeMs: a.runtimeMs + e.runtimeMs + (pic?.runtimeMs ?? 0) + b.runtimeMs };
      } else r = a;
    } else r = await ffmpeg("render.sh");
    const out: RenderResult = { ...r, charts, output: `${chartNote}${r.output}`, durationMs: job.durationMs, file: path.join(jobDir, "video.mp4") };
    if (edit && r.exitCode === 0) {
      let log = "";
      try { log = readFileSync(path.join(jobDir, "quality.log"), "utf8"); } catch { /* not measured: the gate counts it as failed */ }
      let beatsMs: number[] = [];
      try { beatsMs = ((JSON.parse(readFileSync(path.join(jobDir, "beats.json"), "utf8")) as { beats?: number[] }).beats ?? []).map((b) => Math.round(b * 1000)); } catch { /* no music beats */ }
      out.quality = qualityGate({ shots: edit.shots, durationMs: edit.durationMs, hook: scenes[0]?.heading ?? "", log, width: FORMATS[format].w, height: FORMATS[format].h, layout: FORMATS[format], beatsMs });
      out.edits = [...EDIT_RULES];
      out.creatorEdit = editor;
    }
    return out;
  }
}

export const disabledRenderer: Renderer = {
  enabled: false,
  render: async () => ({ exitCode: 1, timedOut: false, output: "No media renderer configured (MEDIA=off).", runtimeMs: 0, durationMs: 0, file: "" }),
};
