import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FormatName, Layout, Scene, SceneTiming } from "./render.js";
import { FORMATS, finalAudioGraph, LOUDNESS, srt, wrap } from "./render.js";
import { assCaptions, estimateWords, ff, groupWords, THEMES, type ThemeName, type Word } from "./style.js";
import { wavDurationMs } from "./voice.js";

/**
 * The footage edit (joe, 16 Dec 2026: "real quality ... catchy vibes, first
 * seconds catch, great quality"). Instead of slides, each scene is cut from
 * real HD clips:
 *   - a new shot every 1.2 to 2.2 seconds, on the music's beat where one fits;
 *   - the very first cut inside 1.5 seconds, the hook text over the first shot;
 *   - every other shot punched in (a jump zoom), which reads as energy;
 *   - one colour grade on every clip so they look like one video;
 *   - big 3-word captions in the middle, a soft shade behind them;
 *   - a version with music (YouTube) and one with the voice only, so joe can
 *     add a trending sound inside TikTok or Instagram, where it is licensed.
 * Everything is written by the Town as files; nothing the model wrote is run.
 */

export const EDIT = { minShotMs: 1200, maxShotMs: 2200, firstCutMs: 1500, punch: 1.12 } as const;
/** Editing rules this edit applies (Video Lab rule keys). */
export const EDIT_RULES = ["edit_fast_cuts", "edit_zoom_punch", "edit_big_captions"] as const;

export interface Shot { scene: number; clip: number; startMs: number; durMs: number; offsetMs: number; zoom: number }

/**
 * Cuts each scene into shots. Cuts land on a beat when one falls inside the
 * allowed window, else at the longest allowed shot. Shots rotate through the
 * scene's clips and move further into a clip each time it comes back, so no
 * frame repeats.
 */
export function planShots(sceneMs: number[], clips: Array<Array<{ durationS: number }>>, beatsMs: number[] = [], e: { minShotMs: number; maxShotMs: number; firstCutMs: number; punch: number } = EDIT): Shot[] {
  const beats = [...beatsMs].filter((b) => Number.isFinite(b)).sort((a, b) => a - b);
  const shots: Shot[] = [];
  let t = 0;
  let n = 0;
  sceneMs.forEach((len, si) => {
    const end = t + len;
    const sc = clips[si] ?? [];
    const used = sc.map(() => 0);
    let k = 0;
    while (t < end - 1) {
      const first = shots.length === 0;
      const lo = t + (first ? Math.min(e.minShotMs, e.firstCutMs - 300) : e.minShotMs);
      const hi = t + (first ? e.firstCutMs : e.maxShotMs);
      let cut = beats.find((b) => b >= lo && b <= hi) ?? hi;
      // Never leave a sliver at the end of a scene: stretch the last shot instead.
      if (end - cut < e.minShotMs * 0.6) cut = end;
      cut = Math.min(cut, end);
      const ci = sc.length ? k % sc.length : 0;
      const clipMs = Math.max(1000, (sc[ci]?.durationS ?? 10) * 1000);
      const dur = cut - t;
      let off = used[ci] ?? 0;
      if (off + dur > clipMs - 100) off = Math.max(0, (off + 400) % Math.max(1, clipMs - dur - 100));
      shots.push({ scene: si + 1, clip: ci + 1, startMs: t, durMs: dur, offsetMs: Math.round(off), zoom: n % 2 === 1 ? e.punch : 1 });
      used[ci] = off + dur;
      t = cut;
      k++;
      n++;
    }
    t = end;
  });
  return shots;
}

/** The grade every clip gets, so clips from different people look like one video. */
export const GRADE = "eq=contrast=1.07:saturation=1.12:brightness=-0.015:gamma=0.98";

/**
 * Writes the edit job next to the scene_<n>.wav files and clip_<scene>_<k>.mp4
 * staged in jobDir: shot list, captions, hook text, and render.sh. Ends with a
 * quality pass that measures loudness, black frames and frozen frames.
 */
export function writeEditJob(jobDir: string, scenes: Scene[], format: FormatName = "vertical", themeName: ThemeName = "night"): { durationMs: number; timings: SceneTiming[]; shots: Shot[]; allCaptions: string } {
  const f: Layout = FORMATS[format];
  const theme = THEMES[themeName] ?? THEMES.night;
  const footage = JSON.parse(readFileSync(path.join(jobDir, "footage.json"), "utf8")) as { scenes: Array<Array<{ id: string; durationS: number }>> };
  const speech = scenes.map((_, i) => wavDurationMs(readFileSync(path.join(jobDir, `scene_${i + 1}.wav`))));
  let beats: number[] = [];
  try { beats = ((JSON.parse(readFileSync(path.join(jobDir, "beats.json"), "utf8")) as { beats?: number[] }).beats ?? []).map((b) => Math.round(b * 1000)); } catch { /* no music beats */ }
  // Short pauses between scenes keep the pace up.
  const pad = 350;
  const sceneMs = speech.map((s) => s + pad);
  const total = sceneMs.reduce((a, b) => a + b, 0);
  const shots = planShots(sceneMs, footage.scenes, beats);
  const lines = ["set -e", "cd /job"];

  // 1. Every shot: cut from its clip, filled to the frame, punched in or not, graded, 30 fps.
  shots.forEach((s, i) => {
    const w = Math.round(f.w * s.zoom / 2) * 2, h = Math.round(f.h * s.zoom / 2) * 2;
    lines.push(`ffmpeg -nostdin -y -v error -ss ${(s.offsetMs / 1000).toFixed(3)} -i clip_${s.scene}_${s.clip}.mp4 -t ${(s.durMs / 1000).toFixed(3)} -an `
      + `-vf "scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${f.w}:${f.h},setsar=1,fps=30,${GRADE},format=yuv420p" `
      + `-c:v libx264 -preset veryfast -crf 19 shot_${i + 1}.mp4`);
  });
  writeFileSync(path.join(jobDir, "shots.txt"), `${shots.map((_, i) => `file 'shot_${i + 1}.mp4'`).join("\n")}\n`);

  // 2. The voice: each scene's narration plus a short pause, joined.
  const voiceList: string[] = [];
  scenes.forEach((_, i) => {
    lines.push(`ffmpeg -nostdin -y -v error -i scene_${i + 1}.wav -af "aresample=48000,apad=pad_dur=${(pad / 1000).toFixed(3)}" -ac 2 voice_${i + 1}.wav`);
    voiceList.push(`file 'voice_${i + 1}.wav'`);
  });
  writeFileSync(path.join(jobDir, "voice.txt"), `${voiceList.join("\n")}\n`);

  // 3. Captions over the whole video, 3 words at a time, the spoken word highlighted.
  const words: Word[] = [];
  const all: Array<{ start: number; end: number; text: string }> = [];
  let off = 0;
  scenes.forEach((sc, i) => {
    let w: Word[];
    try { w = JSON.parse(readFileSync(path.join(jobDir, `scene_${i + 1}.words.json`), "utf8")) as Word[]; } catch { w = estimateWords(sc.narration, speech[i]!); }
    w = w.map((x) => ({ word: x.word.replace(/[{}\\]/g, ""), start: x.start + off, end: x.end + off })).filter((x) => x.word);
    words.push(...w);
    for (const g of groupWords(w, f.capWords)) all.push({ start: g[0]!.start, end: g.at(-1)!.end, text: g.map((x) => x.word).join(" ") });
    off += sceneMs[i]!;
  });
  writeFileSync(path.join(jobDir, "captions.ass"), assCaptions(words, { w: f.w, h: f.h, x: Math.round(f.w / 2), y: f.capY, size: Math.round(f.capSize * 1.08), theme, groupSize: f.capWords, endMs: total }));

  // 4. The hook: scene 1's heading, huge, over the first shots, gone by the time captions take over.
  const hook = wrap(scenes[0]?.heading ?? "", f.hookWrap).slice(0, 3);
  const hookEnd = Math.min(2.4, Math.max(1.6, (speech[0] ?? 2000) / 1000));
  const draw: string[] = [];
  hook.forEach((l, k) => {
    writeFileSync(path.join(jobDir, `hook_${k}.txt`), l);
    const size = f.hookSize;
    draw.push(`drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:textfile=hook_${k}.txt:expansion=none:fontcolor=${ff(k === hook.length - 1 ? theme.accent : theme.text)}:fontsize=${size}:borderw=${Math.round(size / 14)}:bordercolor=0x000000@0.8:x=(w-text_w)/2:y=${f.hookY + k * Math.round(size * 1.15)}:enable='lt(t,${hookEnd.toFixed(2)})':alpha='min(1,t/0.12)'`);
  });
  // A soft shade behind the captions so they stay readable on any clip.
  const shade = `drawbox=x=0:y=${f.capY - Math.round(f.capSize * 1.6)}:w=iw:h=${Math.round(f.capSize * 3.2)}:color=black@0.28:t=fill`;
  writeFileSync(path.join(jobDir, "video.graph"), `[0:v]${shade},${draw.length ? `${draw.join(",")},` : ""}ass=captions.ass,format=yuv420p[v]`);

  // 5. Join, add the picture's text, then two soundtracks: with music (YouTube) and voice only (add a trending sound in the app).
  const music = (() => { try { readFileSync(path.join(jobDir, "music.audio")); return true; } catch { return false; } })();
  writeFileSync(path.join(jobDir, "final.graph"), finalAudioGraph(total / 1000, music));
  const secs = (total / 1000).toFixed(3);
  lines.push(
    "ffmpeg -nostdin -y -v error -f concat -safe 0 -i shots.txt -c copy joined.mp4",
    "ffmpeg -nostdin -y -v error -f concat -safe 0 -i voice.txt -c pcm_s16le voice.wav",
    `ffmpeg -nostdin -y -v error -i joined.mp4 -filter_complex_script video.graph -map "[v]" -t ${secs} -c:v libx264 -preset veryfast -crf 19 -r 30 picture.mp4`,
    // Input order matches finalAudioGraph: voice is [0:a], music [1:a], picture last.
    `ffmpeg -nostdin -y -v error -i voice.wav ${music ? "-stream_loop -1 -i music.audio " : ""}-i picture.mp4 -filter_complex_script final.graph -map ${music ? 2 : 1}:v -map "[a]" -c:v copy -c:a aac -b:a 160k -ar 48000 -ac 2 -t ${secs} -movflags +faststart video.mp4`,
    `ffmpeg -nostdin -y -v error -i voice.wav -i picture.mp4 -filter_complex "[0:a]${LOUDNESS},aresample=48000[a]" -map 1:v -map "[a]" -c:v copy -c:a aac -b:a 160k -ar 48000 -ac 2 -t ${secs} -movflags +faststart video_voice_only.mp4`,
    // Quality pass: loudness (EBU R128), black frames and frozen frames, written for the Town to read.
    "ffmpeg -nostdin -hide_banner -i video.mp4 -vf \"blackdetect=d=0.4:pix_th=0.08,freezedetect=n=0.003:d=1.2\" -af ebur128 -f null - 2> quality.log || true",
    "rm -f shot_*.mp4 joined.mp4 picture.mp4 voice_*.wav voice.wav",
    "echo rendered",
  );
  writeFileSync(path.join(jobDir, "render.sh"), `${lines.join("\n")}\n`);
  writeFileSync(path.join(jobDir, "captions.srt"), srt(all));
  writeFileSync(path.join(jobDir, "shots.json"), JSON.stringify(shots));
  return { durationMs: total, timings: sceneMs.map((d, i) => ({ index: i + 1, durationMs: d })), shots, allCaptions: srt(all) };
}

export interface QualityCheck { name: string; ok: boolean; detail: string; weight: number }
export interface Quality { score: number; pass: boolean; checks: QualityCheck[] }
/** Below this the video goes back before joe sees it. */
export const QUALITY_BAR = 80;

/** Reads the FFmpeg quality pass. Missing numbers count as failed checks, never as passed. */
export function parseQualityLog(log: string): { lufs: number | null; truePeak: number | null; blackS: number; frozenS: number } {
  const lufs = /Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/.exec(log)?.[1];
  const tp = /True peak:\s*\n\s*Peak:\s*(-?[\d.]+) dBFS/.exec(log)?.[1];
  const black = [...log.matchAll(/black_duration:\s*([\d.]+)/g)].reduce((s, m) => s + Number(m[1]), 0);
  const frozen = [...log.matchAll(/freeze_duration:\s*([\d.]+)/g)].reduce((s, m) => s + Number(m[1]), 0);
  return { lufs: lufs !== undefined ? Number(lufs) : null, truePeak: tp !== undefined ? Number(tp) : null, blackS: Math.round(black * 100) / 100, frozenS: Math.round(frozen * 100) / 100 };
}

/**
 * The quality gate (joe: "the actual footage can not be this sloppy"). Scored
 * from the shot plan, the script and the measured file; no model involved.
 */
export function qualityGate(p: { shots: Shot[]; durationMs: number; hook: string; log: string; width: number; height: number }): Quality {
  const m = parseQualityLog(p.log);
  const secs = p.durationMs / 1000;
  const firstCut = p.shots[1]?.startMs ?? p.durationMs;
  const cutsPer10 = secs ? ((p.shots.length - 1) / secs) * 10 : 0;
  const longest = Math.max(0, ...p.shots.map((s) => s.durMs));
  const checks: QualityCheck[] = [
    { name: "length", weight: 15, ok: secs >= 10 && secs <= 60, detail: `${secs.toFixed(1)} s (10 to 60)` },
    { name: "first cut", weight: 15, ok: firstCut <= EDIT.firstCutMs + 1, detail: `${(firstCut / 1000).toFixed(1)} s (by ${EDIT.firstCutMs / 1000} s)` },
    { name: "pace", weight: 15, ok: cutsPer10 >= 4, detail: `${cutsPer10.toFixed(1)} cuts per 10 s (4 or more)` },
    { name: "no long shot", weight: 5, ok: longest <= 3500, detail: `longest shot ${(longest / 1000).toFixed(1)} s (3.5 at most)` },
    { name: "hook", weight: 15, ok: p.hook.trim().length > 0 && p.hook.trim().length <= 40, detail: `${p.hook.trim().length} characters (1 to 40)` },
    { name: "full HD vertical", weight: 10, ok: p.width === 1080 && p.height === 1920, detail: `${p.width}x${p.height}` },
    { name: "loudness", weight: 10, ok: m.lufs !== null && m.lufs >= -16 && m.lufs <= -12, detail: m.lufs === null ? "not measured" : `${m.lufs} LUFS (-16 to -12)` },
    { name: "no black frames", weight: 10, ok: !/Integrated loudness/.test(p.log) ? false : m.blackS === 0, detail: `${m.blackS} s black` },
    { name: "no frozen picture", weight: 5, ok: !/Integrated loudness/.test(p.log) ? false : m.frozenS === 0, detail: `${m.frozenS} s frozen` },
  ];
  const score = 100 - checks.filter((c) => !c.ok).reduce((s, c) => s + c.weight, 0);
  return { score, pass: score >= QUALITY_BAR, checks };
}
