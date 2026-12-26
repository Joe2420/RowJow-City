/**
 * The motion studio inside the Town (joe, 24 Dec 2026: "can this now be created in my town locally?").
 *
 * The studio itself is sandbox/motion (Python, local models on this PC). The Town hands it a script and gets one video back,
 * told by Rex or by Koda: they take turns (joe, 26 Dec 2026), which takes half the time of making both. sandbox/motion/autoplan.py writes the shot plan, so no person is needed between script and video.
 * One video at a time on the one graphics card; the PC's model servers are started first if they are down.
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const MOTION_CHARACTERS = ["rex", "koda"] as const;
export type MotionCharacter = (typeof MOTION_CHARACTERS)[number];

/** Music per character for the Town's moods: Rex gets drive, Koda a calm lo-fi bed. */
const MUSIC: Record<string, { rex: string; koda: string }> = {
  calm: { rex: "warm laid-back funk at 92 bpm, soft bass, light claps", koda: "lo-fi chillhop at 76 bpm, soft Rhodes, vinyl crackle" },
  tense: { rex: "tense funk groove at 100 bpm that opens up into a bright chorus", koda: "lo-fi at 76 bpm, tense plucks that resolve into warm pads" },
  default: { rex: "punchy funk-pop at 106 bpm, slap bass, bright brass, claps", koda: "lo-fi chillhop at 80 bpm, warm Rhodes, light boom-bap drums" },
};

export interface MotionScene { heading: string; narration: string }

/** The studio's script format: who tells it, a music brief per character; sandbox/motion/autoplan.py stages the rest. */
export function motionScript(title: string, scenes: MotionScene[], mood: string, who: MotionCharacter): Record<string, unknown> {
  return {
    title,
    versions: [who],
    music: MUSIC[mood] ?? MUSIC.default,
    target_seconds: 22,
    scenes: scenes.map((s) => ({ heading: s.heading, narration: s.narration })),
  };
}

export interface MotionResult { ok: boolean; videos: Partial<Record<MotionCharacter, string>>; log: string }

export interface MotionStudio {
  readonly enabled: boolean;
  /** Makes the script's video in dir with one character; progress gets short notes such as "Rex: voice". */
  make(dir: string, name: string, who: MotionCharacter, script: Record<string, unknown>, progress: (note: string) => Promise<void>): Promise<MotionResult>;
  /** joe's pick between the two versions of an older video, kept in reference/choices.jsonl so the studio learns which suits which script. */
  remember(choice: { script: string; title: string; chosen: MotionCharacter; words?: string }): void;
}

export const noMotion: MotionStudio = {
  enabled: false,
  make: async () => ({ ok: false, videos: {}, log: "The motion studio is not set up on this PC (STUDIO_PYTHON)." }),
  remember: () => undefined,
};

/** One line of reference/choices.jsonl, in the same shape as the hand-written ones. */
export function choiceLine(c: { script: string; title: string; chosen: MotionCharacter; words?: string }, day = new Date()): string {
  return JSON.stringify({ day: day.toISOString().slice(0, 10), script: c.script, title: c.title, via: "town", video: c.script, chosen: c.chosen, over: c.chosen === "rex" ? "koda" : "rex", ...(c.words ? { words: c.words } : {}) });
}

const STEPS: Record<string, string> = {
  voice: "recording the voice", "pictures of the character": "drawing the poses", "pictures of the sets": "drawing the sets", "cut-outs": "cutting out the character",
  "arm gestures": "animating", "moving backgrounds": "moving backgrounds", "3D props": "3D props", music: "music", editing: "editing", sound: "sound", "listening to the video": "listening check",
};

/** What one line of make.py's output means for the progress note; null when it says nothing new. */
export function progressNote(line: string, who: MotionCharacter | null): { who?: MotionCharacter; note?: string; video?: string } | null {
  const w = /^==== (rex|koda):/.exec(line);
  if (w) return { who: w[1] as MotionCharacter, note: `${w[1] === "rex" ? "Rex" : "Koda"}: starting` };
  const step = /^> (.+)$/.exec(line.trim());
  if (step && who) return { note: `${who === "rex" ? "Rex" : "Koda"}: ${STEPS[step[1]!] ?? step[1]}` };
  const v = /^video: (.+\.mp4)$/.exec(line.trim());
  if (v) return { video: v[1] };
  return null;
}

/**
 * Runs sandbox/motion/make.py with the PC's ComfyUI Python. On Windows the model servers are started first with
 * scripts/studio-practice-up.ps1, the same check the nightly practice uses.
 */
export function motionStudio(opts: { python?: string; repo: string; timeoutMs?: number; startServers?: boolean }): MotionStudio {
  const python = opts.python?.trim();
  if (!python) return noMotion;
  const run = (cmd: string, args: string[], cwd: string, onLine: (l: string) => void, timeoutMs: number) => new Promise<number>((resolve) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } });
    let rest = "";
    const feed = (b: Buffer) => { rest += b.toString("utf8"); const lines = rest.split(/\r?\n/); rest = lines.pop() ?? ""; for (const l of lines) onLine(l); };
    child.stdout.on("data", feed); child.stderr.on("data", feed);
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("error", (e) => { onLine(`could not start ${cmd}: ${e.message}`); clearTimeout(timer); resolve(-1); });
    child.on("close", (code) => { if (rest) onLine(rest); clearTimeout(timer); resolve(code ?? -1); });
  });
  return {
    enabled: true,
    remember(c) {
      try { appendFileSync(path.join(opts.repo, "reference", "choices.jsonl"), `${choiceLine(c)}\n`); } catch { /* the pick is in the Town's records anyway */ }
    },
    async make(dir, name, character, script, progress) {
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${name}.json`);
      writeFileSync(file, JSON.stringify(script, null, 1));
      const lines: string[] = [];
      const keep = (l: string) => { lines.push(l); if (lines.length > 400) lines.shift(); };
      if (opts.startServers ?? process.platform === "win32") {
        await progress("Starting the model servers");
        const up = path.join(opts.repo, "scripts", "studio-practice-up.ps1");
        if (existsSync(up)) await run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", up], opts.repo, keep, 15 * 60_000);
      }
      let who: MotionCharacter | null = null;
      const videos: Partial<Record<MotionCharacter, string>> = {};
      const notes: Promise<void>[] = [];
      const code = await run(python, [path.join(opts.repo, "sandbox", "motion", "make.py"), file, "--auto", "--only", character, "--name", name, "--out", path.join(dir, "out")], path.join(opts.repo, "sandbox", "motion"), (l) => {
        keep(l);
        const p = progressNote(l, who);
        if (!p) return;
        if (p.who) who = p.who;
        if (p.video && who) videos[who] = p.video;
        if (p.note) notes.push(progress(p.note).catch(() => undefined));
      }, opts.timeoutMs ?? 3 * 3600_000);
      await Promise.all(notes);
      return { ok: code === 0 && Boolean(videos[character] && existsSync(videos[character]!)), videos, log: lines.slice(-40).join("\n") };
    },
  };
}
