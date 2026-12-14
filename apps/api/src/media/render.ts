import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runDocker, type CheckResult } from "../engineering/sandbox.js";
import { wavDurationMs } from "./voice.js";

/**
 * Renders a narrated slide video with FFmpeg in a locked-down container
 * (no network, no capabilities, read-only root; only the job folder is
 * writable). The Town writes every input file itself (slide text, captions,
 * the render script) from validated scene data, so nothing the model wrote
 * is ever run as a command.
 */

export interface Scene { heading: string; bullets: string[]; narration: string }
export interface SceneTiming { index: number; durationMs: number }
export interface RenderResult extends CheckResult { durationMs: number; file: string }

export interface Renderer {
  readonly enabled: boolean;
  /** Renders scene_<n>.wav + text into video.mp4 inside jobDir. */
  render(jobDir: string, scenes: Scene[], format?: FormatName): Promise<RenderResult>;
}

/**
 * Two layouts. "vertical" is 9:16 for Instagram Reels, YouTube Shorts, TikTok
 * and X: text stays clear of the top bar, the right-hand buttons and the
 * bottom caption area those apps draw over the video. "landscape" is 16:9
 * for watching on a computer.
 */
export interface Layout {
  w: number; h: number; x: number;
  titleWrap: number; titleLines: number; titleSize: number; titleY: number; titleStep: number;
  bodyWrap: number; bodyLines: number; bodySize: number; bodyGap: number; bodySpacing: number;
  brand: string; brandSize: number; bar: string; ruleW: number;
  capWrap: number; capStyle: string;
}
export const FORMATS = {
  landscape: {
    w: 1280, h: 720, x: 80,
    titleWrap: 36, titleLines: 2, titleSize: 52, titleY: 70, titleStep: 66,
    bodyWrap: 50, bodyLines: 9, bodySize: 34, bodyGap: 44, bodySpacing: 16,
    brand: "x=w-tw-48:y=28", brandSize: 20, bar: "drawbox=x=0:y=0:w=14:h=ih", ruleW: 220,
    capWrap: 62, capStyle: "FontSize=15,PrimaryColour=&H00FFFFFF,BackColour=&H99000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=24",
  },
  vertical: {
    w: 1080, h: 1920, x: 72,
    titleWrap: 20, titleLines: 3, titleSize: 80, titleY: 330, titleStep: 98,
    bodyWrap: 26, bodyLines: 9, bodySize: 50, bodyGap: 64, bodySpacing: 22,
    brand: "x=72:y=250", brandSize: 32, bar: "drawbox=x=0:y=0:w=iw:h=16", ruleW: 260,
    capWrap: 24, capStyle: "FontSize=12,Bold=1,PrimaryColour=&H00FFFFFF,BackColour=&HAA000000,BorderStyle=4,Outline=0,Shadow=0,MarginL=12,MarginR=24,MarginV=72",
  },
} satisfies Record<string, Layout>;
export type FormatName = keyof typeof FORMATS;
export const FORMAT_NAMES = Object.keys(FORMATS) as FormatName[];
const PAD_MS = 700; // a short pause after each scene's narration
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

/**
 * Writes the job's inputs (text files, captions, render script) next to the
 * scene_<n>.wav files already in jobDir, and returns the total length.
 */
export function writeJob(jobDir: string, scenes: Scene[], format: FormatName = "landscape"): { durationMs: number; timings: SceneTiming[]; allCaptions: string } {
  mkdirSync(jobDir, { recursive: true });
  const timings: SceneTiming[] = [];
  const lines = ["set -e", "cd /job"];
  const list: string[] = [];
  const all: Array<{ start: number; end: number; text: string }> = [];
  let offset = 0;
  scenes.forEach((scene, i) => {
    const n = i + 1;
    const wav = path.join(jobDir, `scene_${n}.wav`);
    const speech = wavDurationMs(readFileSync(wav));
    const dur = speech + PAD_MS;
    timings.push({ index: n, durationMs: dur });
    const f: Layout = FORMATS[format];
    const { title, body } = slideText(scene, f);
    writeFileSync(path.join(jobDir, `scene_${n}_title.txt`), title.join("\n"));
    writeFileSync(path.join(jobDir, `scene_${n}_body.txt`), body.join("\n") || " ");
    writeFileSync(path.join(jobDir, `scene_${n}_footer.txt`), format === "vertical" ? "ROWJOW CITY" : `Rowjow City · Video and Media · ${n}/${scenes.length}`);
    const cues = captions(scene.narration, speech, 0, f.capWrap);
    writeFileSync(path.join(jobDir, `scene_${n}.srt`), srt(cues));
    all.push(...cues.map((c) => ({ ...c, start: c.start + offset, end: c.end + offset })));
    offset += dur;
    const bodyY = f.titleY + title.length * f.titleStep + f.bodyGap;
    const vf = [
      `${f.bar}:color=0xffd36b:t=fill`,
      `drawbox=x=${f.x}:y=${bodyY - Math.round(f.bodyGap / 2)}:w=${f.ruleW}:h=${format === "vertical" ? 6 : 4}:color=0x6b7cff:t=fill`,
      `drawtext=fontfile=${FONT_BOLD}:textfile=scene_${n}_title.txt:expansion=none:fontcolor=0xffd36b:fontsize=${f.titleSize}:line_spacing=12:x=${f.x}:y=${f.titleY}`,
      `drawtext=fontfile=${FONT}:textfile=scene_${n}_body.txt:expansion=none:fontcolor=0xe8e6f0:fontsize=${f.bodySize}:line_spacing=${f.bodySpacing}:x=${f.x}:y=${bodyY}`,
      `drawtext=fontfile=${FONT}:textfile=scene_${n}_footer.txt:expansion=none:fontcolor=0x9aa0b8:fontsize=${f.brandSize}:${f.brand}`,
      `subtitles=scene_${n}.srt:force_style='FontName=DejaVu Sans,${f.capStyle}'`,
    ].join(",");
    lines.push(
      `ffmpeg -nostdin -y -v error -f lavfi -i color=c=0x0b0d1c:s=${f.w}x${f.h}:r=30 -i scene_${n}.wav -t ${(dur / 1000).toFixed(3)} ` +
      `-vf "${vf}" -af apad -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -ar 48000 -ac 2 part_${n}.mp4`,
    );
    list.push(`file 'part_${n}.mp4'`);
  });
  writeFileSync(path.join(jobDir, "parts.txt"), `${list.join("\n")}\n`);
  writeFileSync(path.join(jobDir, "captions.srt"), srt(all));
  lines.push("ffmpeg -nostdin -y -v error -f concat -safe 0 -i parts.txt -c copy -movflags +faststart video.mp4", "rm -f part_*.mp4", "echo rendered");
  writeFileSync(path.join(jobDir, "render.sh"), `${lines.join("\n")}\n`);
  return { durationMs: offset, timings, allCaptions: srt(all) };
}

export class DockerRenderer implements Renderer {
  readonly enabled = true;
  constructor(private readonly image: string, private readonly stopFile: string, private readonly timeoutMs = 15 * 60_000) {}
  async render(jobDir: string, scenes: Scene[], format: FormatName = "landscape"): Promise<RenderResult> {
    const job = writeJob(jobDir, scenes, format);
    // On Linux, run as the owner of the job folder so the container can write to it. Docker Desktop (Windows) maps this itself.
    const user = typeof process.getuid === "function" && process.platform === "linux" ? ["--user", `${process.getuid()}:${process.getgid?.() ?? process.getuid()}`] : [];
    const r = await runDocker([
      "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--memory", "2g", "--pids-limit", "256", "--read-only", "--tmpfs", "/tmp:rw,size=256m",
      "-e", "HOME=/tmp", "-e", "XDG_CACHE_HOME=/tmp/cache", ...user,
      "-v", `${path.resolve(jobDir)}:/job`, "-w", "/job", this.image, "sh", "/job/render.sh",
    ], `rowjow-media-${Date.now()}`, this.stopFile, this.timeoutMs);
    return { ...r, durationMs: job.durationMs, file: path.join(jobDir, "video.mp4") };
  }
}

export const disabledRenderer: Renderer = {
  enabled: false,
  render: async () => ({ exitCode: 1, timedOut: false, output: "No media renderer configured (MEDIA=off).", runtimeMs: 0, durationMs: 0, file: "" }),
};
