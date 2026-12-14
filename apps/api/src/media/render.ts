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
  render(jobDir: string, scenes: Scene[]): Promise<RenderResult>;
}

export const W = 1280;
export const H = 720;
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
export function slideText(scene: Scene): { title: string[]; body: string[] } {
  const title = wrap(scene.heading, 36).slice(0, 2);
  const body: string[] = [];
  for (const b of scene.bullets.slice(0, 5)) {
    const lines = wrap(b, 50);
    lines.forEach((l, i) => body.push(`${i === 0 ? "• " : "  "}${l}`));
  }
  return { title, body: body.slice(0, 9) };
}

const ts = (ms: number) => {
  const h = Math.floor(ms / 3_600_000), m = Math.floor(ms / 60_000) % 60, s = Math.floor(ms / 1000) % 60, x = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(x).padStart(3, "0")}`;
};

/** Caption chunks for one scene, timed in proportion to their length across the narration. */
export function captions(narration: string, durationMs: number, offsetMs = 0): Array<{ start: number; end: number; text: string }> {
  const chunks: string[] = [];
  for (const sentence of narration.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/)) {
    for (const l of wrap(sentence, 62)) chunks.push(l);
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
export function writeJob(jobDir: string, scenes: Scene[]): { durationMs: number; timings: SceneTiming[]; allCaptions: string } {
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
    const { title, body } = slideText(scene);
    writeFileSync(path.join(jobDir, `scene_${n}_title.txt`), title.join("\n"));
    writeFileSync(path.join(jobDir, `scene_${n}_body.txt`), body.join("\n") || " ");
    writeFileSync(path.join(jobDir, `scene_${n}_footer.txt`), `Rowjow City · Video and Media · ${n}/${scenes.length}`);
    const cues = captions(scene.narration, speech);
    writeFileSync(path.join(jobDir, `scene_${n}.srt`), srt(cues));
    all.push(...cues.map((c) => ({ ...c, start: c.start + offset, end: c.end + offset })));
    offset += dur;
    const bodyY = 70 + title.length * 66 + 44;
    const vf = [
      "drawbox=x=0:y=0:w=14:h=ih:color=0xffd36b:t=fill",
      `drawbox=x=80:y=${bodyY - 22}:w=220:h=4:color=0x6b7cff:t=fill`,
      `drawtext=fontfile=${FONT_BOLD}:textfile=scene_${n}_title.txt:expansion=none:fontcolor=0xffd36b:fontsize=52:line_spacing=12:x=80:y=70`,
      `drawtext=fontfile=${FONT}:textfile=scene_${n}_body.txt:expansion=none:fontcolor=0xe8e6f0:fontsize=34:line_spacing=16:x=80:y=${bodyY}`,
      `drawtext=fontfile=${FONT}:textfile=scene_${n}_footer.txt:expansion=none:fontcolor=0x9aa0b8:fontsize=20:x=w-tw-48:y=28`,
      `subtitles=scene_${n}.srt:force_style='FontName=DejaVu Sans,FontSize=15,PrimaryColour=&H00FFFFFF,BackColour=&H99000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=24'`,
    ].join(",");
    lines.push(
      `ffmpeg -nostdin -y -v error -f lavfi -i color=c=0x0b0d1c:s=${W}x${H}:r=25 -i scene_${n}.wav -t ${(dur / 1000).toFixed(3)} ` +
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
  async render(jobDir: string, scenes: Scene[]): Promise<RenderResult> {
    const job = writeJob(jobDir, scenes);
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
