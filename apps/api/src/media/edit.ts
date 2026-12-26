import { CHANNEL_PLATFORMS, intoCovered } from "./safe-zones.js";
import { cutsOnBeat } from "./tempo.js";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { FormatName, Layout, Scene, SceneTiming } from "./render.js";
import { FORMATS, finalAudioGraph, LOUDNESS, srt, wrap } from "./render.js";
import { estimateWords, gluePunctuation, groupWords, headingEvents, isStrong, popCaptions, starredWords, THEMES, type ThemeName, type Word } from "./style.js";
import { wavDurationMs } from "./voice.js";
import { alignWords, energyDb, readPcm, speechSpans, trimRange, alignToHeard } from "./align.js";
import { mouthTrack, planActs, type Act } from "./cartoon.js";
import { placeText, titleStyle, type Box, type Palette, type PictureLook, type TitleStyle } from "./palette.js";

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

/** A number said in the script, to count up on screen: "90%", "$10,000", "1.5x", "3". */
export function parseNumber(word: string): { value: number; prefix: string; suffix: string; decimals: number } | null {
  const m = /^([$€£]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(%|x|k|K)?[.!?,;:]*$/.exec(word.replace(/\*/g, ""));
  if (!m) return null;
  const value = Number(`${m[2]!.replace(/,/g, "")}${m[3] ? `.${m[3]}` : ""}`);
  if (!Number.isFinite(value)) return null;
  return { value, prefix: m[1] ?? "", suffix: m[4] ?? "", decimals: m[3]?.length ?? 0 };
}

/** The creator edit's input (edit.json): all from the checked script and the measured voice. */
export function editProps(o: {
  style?: "footage" | "cartoon" | "kinetic" | "sketch" | "studio" | "story"; hero?: string; story?: StoryShot[]; places?: Array<{ start: number; end: number; wordsTop: number }>; titles?: Array<{ start: number; end: number; top: number; height: number; style: TitleStyle }>; acts?: Act[]; mouth?: number[];
  f: Layout; theme: { accent: string; text: string }; total: number; words: Word[]; starred: Set<string>; sceneStarts: number[]; sceneMs: number[]; beats: number[];
  hook: { lines: string[]; end: number }; chapters: Array<{ n: number; lines: string[]; start: number; end: number }>;
}) {
  const sceneEnd = (t: number) => {
    const i = o.sceneStarts.findLastIndex((s) => s <= t);
    return (o.sceneStarts[i] ?? 0) + (o.sceneMs[i] ?? o.total);
  };
  const numbers = o.words.flatMap((w, i) => {
    const n = parseNumber(w.word);
    if (!n || (n.value < 2 && !n.suffix && !n.prefix)) return [];
    // A year or a plain small count is not worth a card; money, percentages and big numbers are.
    if (!n.prefix && !n.suffix && (n.value < 10 || (n.value >= 1900 && n.value <= 2100))) return [];
    const end = Math.min(w.start + 1600, sceneEnd(w.start) - 100, o.words[i + 6]?.start ?? Infinity);
    return end - w.start >= 600 ? [{ text: w.word, ...n, start: w.start, end }] : [];
  });
  return {
    style: o.style ?? "footage", ...(o.hero ? { hero: o.hero } : {}), ...(o.story ? { story: o.story, places: o.places ?? [], titles: o.titles ?? [] } : {}), acts: o.acts ?? [], mouth: o.mouth ?? [],
    width: o.f.w, height: o.f.h, fps: 30, durationMs: o.total, video: "joined.mp4", accent: o.theme.accent, text: o.theme.text,
    hook: { lines: o.hook.lines.map((l) => l.toUpperCase()), end: o.hook.end },
    chapters: o.chapters.map((c) => ({ ...c, lines: c.lines.map((l) => l.toUpperCase()) })),
    words: o.words.map((w) => ({ word: w.word, start: w.start, end: w.end, strong: isStrong(w.word, o.starred) })),
    numbers, sceneStarts: o.sceneStarts, beats: o.beats, captionY: o.f.capY, titleY: o.f.hookY,
  };
}

/** The hook in two even lines when they fit, else up to three. */
export function hookFit(text: string, width: number): string[] {
  const two = balanced(text, width);
  return two.every((l) => l.length <= Math.round(width * 1.4)) ? two : wrap(text, width).slice(0, 3);
}

/** One line if it fits, else two lines of about the same length (no lonely last word). */
export function balanced(text: string, width: number): string[] {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= width) return t ? [t] : [];
  const words = t.split(" ");
  let best = 1;
  let diff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const d = Math.abs(words.slice(0, i).join(" ").length - words.slice(i).join(" ").length);
    if (d < diff) { diff = d; best = i; }
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** Captions appear this much before their word is heard. */
export const CAPTION_LEAD_MS = 70;
export const EDIT = { minShotMs: 1200, maxShotMs: 2200, firstCutMs: 1500, punch: 1.12 } as const;
/** Editing rules this edit applies (Video Lab rule keys). */
export const EDIT_RULES = ["edit_fast_cuts", "edit_zoom_punch", "edit_big_captions"] as const;

/** The display fonts shipped with the Town (SIL Open Font License), copied into each job. */
export const FONTS_DIR = fileURLToPath(new URL("../../assets/fonts/", import.meta.url));

/** How the picture moves during a shot: slam = a fast zoom out at a scene's start, then the others in turn. */
export type Move = "slam" | "push" | "left" | "pull" | "right";
const MOVES: Move[] = ["push", "left", "pull", "right"];
export interface Shot { scene: number; clip: number; startMs: number; durMs: number; offsetMs: number; zoom: number; move?: Move }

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
    const sceneStart = t;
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
      // The clip for this moment: each clip covers its part of the scene, in the order the words are said.
      const ci = sc.length ? Math.min(sc.length - 1, Math.floor(((t - sceneStart) / len) * sc.length)) : 0;
      const clipMs = Math.max(1000, (sc[ci]?.durationS ?? 10) * 1000);
      const dur = cut - t;
      let off = used[ci] ?? 0;
      if (off + dur > clipMs - 100) off = Math.max(0, (off + 400) % Math.max(1, clipMs - dur - 100));
      shots.push({ scene: si + 1, clip: ci + 1, startMs: t, durMs: dur, offsetMs: Math.round(off), zoom: n % 2 === 1 ? e.punch : 1, move: k === 0 ? "slam" : MOVES[n % MOVES.length]! });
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
export const GRADE = "eq=contrast=1.12:saturation=1.08:brightness=-0.02:gamma=0.97,colorbalance=rs=-0.03:bs=0.04:rh=0.05:bh=-0.04,vignette=angle=PI/5";

/**
 * The picture's movement over one shot, as an FFmpeg zoom factor and crop position (t = seconds into
 * the shot). Every shot moves a little, so nothing sits still; a scene opens with a fast zoom out.
 */
export function motion(move: Move, durS: number): { zoom: string; x: string; y: string } {
  const D = Math.max(0.3, durS).toFixed(3);
  const centre = { x: "(iw-ow)/2", y: "(ih-oh)/2" };
  switch (move) {
    case "slam": return { zoom: `if(lt(t,0.22),1.32-0.30*t/0.22,1.02+0.05*(t-0.22)/${D})`, ...centre };
    case "push": return { zoom: `1.0+0.09*t/${D}`, ...centre };
    case "pull": return { zoom: `1.11-0.09*t/${D}`, ...centre };
    case "left": return { zoom: "1.12", x: `(iw-ow)*(1-t/${D})`, y: centre.y };
    case "right": return { zoom: "1.12", x: `(iw-ow)*t/${D}`, y: centre.y };
  }
}

/**
 * Writes the edit job next to the scene_<n>.wav files and clip_<scene>_<k>.mp4
 * staged in jobDir: shot list, captions, hook text, and render.sh. Ends with a
 * quality pass that measures loudness, black frames and frozen frames.
 */
/** Which drawn look the job asked for (look.txt from the Town), the night den by default. */
function drawnLook(jobDir: string): { style: "cartoon" | "kinetic" | "sketch" | "studio"; hero?: "byte" | "bull" | "spook" } {
  let l = "";
  try { l = readFileSync(path.join(jobDir, "look.txt"), "utf8").trim(); } catch { /* the night den */ }
  // The studio look (21 Dec): the night den set, big kinetic phrases and one of the new heroes.
  if (l === "byte" || l === "bull" || l === "spook") return { style: "studio", hero: l };
  return { style: l === "kinetic" || l === "sketch" ? l : "cartoon" };
}

/** One of the director's shots as the studio made it (story.json). */
export interface StoryPlan { scene: number; shot: number; image: string; camera: string; clip?: string; clipMs?: number; face?: Box | null; look?: PictureLook }
/** The same shot on the timeline, with its text's colours. punchAt: a jump cut closer to the face inside a longer shot. */
export interface StoryShot { start: number; end: number; image: string; camera: string; clip?: string; clipMs?: number; palette?: Palette; punchAt?: number; focus?: { x: number; y: number } }
export const STORY = { minShotMs: 850, maxShotMs: 4500, punchFromMs: 2300 } as const;

/** A scene heading is up this long. */
const STORY_TITLE_MS = 1500;

/** How many shots a scene of this length can carry. */
export const shotCount = (sceneMs: number, planned: number) => Math.max(1, Math.min(planned, Math.floor(sceneMs / STORY.minShotMs)));

/** A good moment to cut: before a new sentence, else a new clause, else a strong word. */
const cutBonus = (ws: Word[], i: number, starred: Set<string>) => (/[.!?…]["'”’]*$/.test(ws[i - 1]!.word) ? 0.5 : /[,;:—–-]$/.test(ws[i - 1]!.word) ? 0.35 : 0) + (isStrong(ws[i]!.word, starred) ? 0.15 : 0);

/** Where to cut a scene into n shots: about even, moved to clause ends and strong words. */
export function sceneCuts(ws: Word[], start: number, end: number, n: number, starred: Set<string> = new Set()): number[] {
  if (n <= 1) return [];
  const ideal = (end - start) / n;
  const spots = ws.map((w, i) => ({ t: w.start, bonus: i ? cutBonus(ws, i, starred) : 0 })).slice(1).filter((s) => s.t > start && s.t < end);
  const cost = (d: number) => ((d - ideal) / ideal) ** 2 * 2 + (d < STORY.minShotMs ? 6 : 0) + (d > STORY.maxShotMs ? 6 : 0);
  let best: { c: number; cuts: number[] } | null = null;
  const walk = (from: number, at: number, left: number, c: number, cuts: number[]) => {
    if (best && c - left * 0.65 >= best.c) return;
    if (!left) { const all = c + cost(end - at); if (!best || all < best.c) best = { c: all, cuts }; return; }
    for (let i = from; i <= spots.length - left; i++) walk(i + 1, spots[i]!.t, left - 1, c + cost(spots[i]!.t - at) - spots[i]!.bonus, [...cuts, spots[i]!.t]);
  };
  walk(0, start, n - 1, 0, []);
  // Too few words to choose from: even parts.
  return (best as { cuts: number[] } | null)?.cuts ?? [...Array(n - 1)].map((_, i) => Math.round(start + ideal * (i + 1)));
}

/** When each of the director's shots is on screen: a scene's shots share it, cut on clause ends and strong words. */
export function storyShots(plan: StoryPlan[], words: Word[], sceneStarts: number[], total: number, starred: Set<string> = new Set()): StoryShot[] {
  const out: StoryShot[] = [];
  sceneStarts.forEach((st, i) => {
    const end = sceneStarts[i + 1] ?? total;
    const own = plan.filter((x) => x.scene === i + 1).sort((a, b) => a.shot - b.shot);
    if (!own.length) return;
    const ws = words.filter((w) => w.start >= st - 100 && w.start < end - 100);
    const n = shotCount(end - st, own.length);
    const at = [st, ...sceneCuts(ws, st, end, n, starred), end];
    own.slice(0, n).forEach((x, k) => {
      const [from, to] = [at[k]!, at[k + 1]!];
      const face = x.face ?? null;
      // A longer shot jumps closer to the face at a good word near its middle, so something new happens every 2 seconds or so.
      const inside = to - from >= STORY.punchFromMs && !(face && face.y1 - face.y0 > 0.5)
        ? ws.map((w, j) => ({ t: w.start, v: j ? cutBonus(ws, j, starred) - Math.abs((w.start - from) / (to - from) - 0.52) * 3 : -9 })).filter((w) => w.t > from + 900 && w.t < to - 800).sort((a, b) => b.v - a.v)[0]?.t
        : undefined;
      out.push({
        start: from, end: to, image: x.image, camera: x.camera, ...(x.clip && x.clipMs ? { clip: x.clip, clipMs: x.clipMs } : {}),
        ...(x.look ? { palette: x.look.palette } : {}), ...(inside !== undefined ? { punchAt: inside } : {}),
        ...(face ? { focus: { x: (face.x0 + face.x1) / 2, y: (face.y0 + face.y1) / 2 } } : {}),
      });
    });
  });
  return out;
}

/** How much closer the jump cut inside a shot goes. */
export const PUNCH_IN = 1.2;
/** A face as big as the edit's zooms can make it (the camera push and the jump cut). */
const zoomed = (b: Box, k: number): Box => { const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; return { x0: cx - (cx - b.x0) * k, x1: cx + (b.x1 - cx) * k, y0: Math.max(0, cy - (cy - b.y0) * k), y1: Math.min(1, cy + (b.y1 - cy) * k) }; };

/** Text places: words per moment, one heading per scene, both clear of every face on screen while they show. */
export function storyText(plan: StoryPlan[], story: StoryShot[], sceneStarts: number[], titleMs: number): { places: Array<{ start: number; end: number; wordsTop: number }>; titles: Array<{ start: number; end: number; top: number; height: number; style: TitleStyle }> } {
  const info = story.map((s) => { const p = plan.find((x) => x.image === s.image)!; return { ...s, face: p.face ? zoomed(p.face, s.punchAt ? PUNCH_IN + 0.05 : 1.08) : null, busy: p.look?.busy ?? [], light: p.look?.light ?? [] }; });
  const places = info.map((s) => ({ start: s.start, end: s.end, wordsTop: placeText([s]).wordsTop }));
  let before: TitleStyle | undefined;
  const titles = sceneStarts.slice(1).flatMap((st) => {
    const on = info.filter((s) => s.start < st + titleMs && s.end > st);
    if (!on.length) return [];
    const place = placeText(on);
    before = titleStyle(on[0]!, place, before);
    return [{ start: st, end: st + titleMs, top: place.titleTop, height: place.titleHeight, style: before }];
  });
  return { places, titles };
}

/** How many frames a shot's clip needs to fill its time at nearly full speed (the video model wants 4n + 1). */
export function framesFor(shotMs: number, fps = 24): number {
  const need = (shotMs / 1000) * 0.92 * fps + 2;
  return Math.max(33, Math.min(97, Math.ceil((need - 1) / 4) * 4 + 1));
}

/** Where each scene's voice speaks, what it says when, and how long each scene is. */
export interface Timeline { heard: Array<{ full: number; from: number; to: number; mouth: number[] }>; speech: number[]; sceneMs: number[]; sceneStarts: number[]; total: number; sceneWords: Word[][]; words: Word[]; starred: Set<string> }
/** Short pauses between scenes keep the pace up. */
const PAUSE_MS = 350;
/** Read from the scene_<n>.wav takes, so the studio can time its clips before the edit. */
export function speechTimeline(jobDir: string, scenes: Array<{ narration: string }>): Timeline {
  // Where each scene's voice really speaks: dead air before and after is cut, captions follow the speech.
  const heard = scenes.map((sc, i) => {
    const wav = readFileSync(path.join(jobDir, `scene_${i + 1}.wav`));
    const full = wavDurationMs(wav);
    const pcm = readPcm(wav);
    const spans = pcm ? speechSpans(pcm.samples, pcm.rate) : [];
    if (!spans.length) return { full, from: 0, to: full, words: null as Word[] | null, mouth: [] as number[] };
    const { from, to } = trimRange(spans, full);
    // Word times from speech-to-text when the studio listened to the take; otherwise from the pauses.
    let asr: Array<{ word: string; start: number; end: number }> = [];
    try { asr = JSON.parse(readFileSync(path.join(jobDir, `scene_${i + 1}.heard.json`), "utf8")); } catch { /* not listened to */ }
    const fromAsr = asr.length ? alignToHeard(sc.narration.replace(/\*/g, ""), asr) : [];
    const words = (fromAsr.length ? fromAsr : alignWords(sc.narration.replace(/\*/g, ""), spans, pcm ? energyDb(pcm.samples, pcm.rate) : [])).map((w) => ({ ...w, start: w.start - from, end: w.end - from }));
    return { full, from, to, words: words.length ? words : null, mouth: pcm ? mouthTrack(pcm.samples, pcm.rate, from, to) : [] };
  });
  const speech = heard.map((h) => h.to - h.from);
  const sceneMs = speech.map((s) => s + PAUSE_MS);
  const starred = new Set<string>();
  const sceneStarts: number[] = [];
  let off = 0;
  const sceneWords = scenes.map((sc, i) => {
    sceneStarts.push(off);
    for (const w of starredWords(sc.narration)) starred.add(w);
    let w: Word[];
    if (heard[i]!.words) w = heard[i]!.words!;
    else try { w = JSON.parse(readFileSync(path.join(jobDir, `scene_${i + 1}.words.json`), "utf8")) as Word[]; } catch { w = estimateWords(sc.narration.replace(/\*/g, ""), speech[i]!); }
    // Each caption comes in a moment before its word is heard, so it reads as on time.
    w = w.map((x) => ({ ...x, start: Math.max(0, x.start - CAPTION_LEAD_MS) }));
    w = gluePunctuation(w.map((x) => ({ word: x.word.replace(/[{}\\]/g, ""), start: x.start + off, end: x.end + off })).filter((x) => x.word));
    off += sceneMs[i]!;
    return w;
  });
  return { heard, speech, sceneMs, sceneStarts, total: off, sceneWords, words: sceneWords.flat(), starred };
}

/** Which sound each cartoon prop makes when it pops in. */
export const PROP_SFX: Record<string, string> = {
  money: "sfx_coin.wav", moneyFly: "sfx_coin.wav", chartUp: "sfx_rise.wav", rocket: "sfx_rise.wav", chartDown: "sfx_fall.wav",
  chart: "sfx_tick.wav", clock: "sfx_tick.wav", calendar: "sfx_tick.wav", warning: "sfx_alarm.wav",
  shield: "sfx_ding.wav", target: "sfx_ding.wav", brain: "sfx_ding.wav", percent: "sfx_ding.wav",
};

/** The prop sounds, made from tones (nothing to license), each about half a second. */
const tone = (inputs: string, graph: string, out: string) => `ffmpeg -nostdin -y -v error ${inputs} -filter_complex "${graph}" -ac 2 ${out}`;
export const SFX_MAKE: Record<string, string> = {
  "sfx_coin.wav": tone("-f lavfi -i \"sine=frequency=1319:duration=0.08:sample_rate=48000\" -f lavfi -i \"sine=frequency=1976:duration=0.35:sample_rate=48000\"", "[0:a]volume=0.7[a];[1:a]afade=t=out:st=0.08:d=0.27,volume=0.7[b];[a][b]concat=n=2:v=0:a=1", "sfx_coin.wav"),
  "sfx_rise.wav": tone("-f lavfi -i \"aevalsrc='0.25*sin(2*PI*(300*t+900*t*t))':d=0.45:s=48000\"", "[0:a]afade=t=in:d=0.05,afade=t=out:st=0.35:d=0.1", "sfx_rise.wav"),
  "sfx_fall.wav": tone("-f lavfi -i \"aevalsrc='0.25*sin(2*PI*(700*t-500*t*t))':d=0.5:s=48000\"", "[0:a]afade=t=out:st=0.3:d=0.2", "sfx_fall.wav"),
  "sfx_tick.wav": tone("-f lavfi -i \"aevalsrc='0.4*sin(2*PI*2400*t)*exp(-60*mod(t,0.16))':d=0.48:s=48000\"", "[0:a]volume=0.5", "sfx_tick.wav"),
  "sfx_alarm.wav": tone("-f lavfi -i \"aevalsrc='0.18*(2*gt(sin(2*PI*880*t),0)-1)*lt(mod(t,0.2),0.1)':d=0.5:s=48000\"", "[0:a]lowpass=f=3000,afade=t=out:st=0.4:d=0.1", "sfx_alarm.wav"),
  "sfx_ding.wav": tone("-f lavfi -i \"aevalsrc='0.22*(sin(2*PI*1568*t)+0.5*sin(2*PI*3136*t))*exp(-6*t)':d=0.6:s=48000\"", "[0:a]volume=1", "sfx_ding.wav"),
};

export function writeEditJob(jobDir: string, scenes: Scene[], format: FormatName = "vertical", themeName: ThemeName = "night"): { durationMs: number; timings: SceneTiming[]; shots: Shot[]; allCaptions: string } {
  const f: Layout = FORMATS[format];
  const theme = THEMES[themeName] ?? THEMES.night;
  // No footage staged: the cartoon edit (the mascot acts the script out), drawn by the editor.
  const cartoon = !existsSync(path.join(jobDir, "footage.json"));
  const footage = cartoon ? { scenes: [] as Array<Array<{ id: string; durationS: number }>> } : JSON.parse(readFileSync(path.join(jobDir, "footage.json"), "utf8")) as { scenes: Array<Array<{ id: string; durationS: number }>> };
  const { heard, speech, sceneMs, sceneStarts, total, sceneWords, words, starred } = speechTimeline(jobDir, scenes);
  let beats: number[] = [];
  try { beats = ((JSON.parse(readFileSync(path.join(jobDir, "beats.json"), "utf8")) as { beats?: number[] }).beats ?? []).map((b) => Math.round(b * 1000)); } catch { /* no music beats */ }
  const pad = PAUSE_MS;
  let shots = cartoon ? [] : planShots(sceneMs, footage.scenes, beats);
  const lines = ["set -e", "cd /job"];

  // 1. Every shot: cut from its clip, filled to the frame, punched in or not, graded, 30 fps.
  shots.forEach((s, i) => {
    const m = motion(s.move ?? "push", s.durMs / 1000);
    // A white flash into every new scene after the first.
    const flash = s.move === "slam" && s.scene > 1 ? ",fade=t=in:st=0:d=0.14:color=white" : "";
    writeFileSync(path.join(jobDir, `shot_${i + 1}.graph`),
      `[0:v]scale=${f.w}:${f.h}:force_original_aspect_ratio=increase,crop=${f.w}:${f.h},setsar=1,fps=30,`
      + `scale=w='2*trunc(${f.w}*(${m.zoom})/2)':h='2*trunc(${f.h}*(${m.zoom})/2)':eval=frame:flags=bicubic,crop=${f.w}:${f.h}:x='${m.x}':y='${m.y}',`
      + `${GRADE}${flash},format=yuv420p[v]`);
    lines.push(`ffmpeg -nostdin -y -v error -ss ${(s.offsetMs / 1000).toFixed(3)} -i clip_${s.scene}_${s.clip}.mp4 -t ${(s.durMs / 1000).toFixed(3)} -an `
      + `-filter_complex_script shot_${i + 1}.graph -map "[v]" -c:v libx264 -preset veryfast -crf 19 shot_${i + 1}.mp4`);
  });
  writeFileSync(path.join(jobDir, "shots.txt"), `${shots.map((_, i) => `file 'shot_${i + 1}.mp4'`).join("\n")}\n`);

  // 2. The voice: each scene's narration plus a short pause, joined.
  const voiceList: string[] = [];
  scenes.forEach((_, i) => {
    const h = heard[i]!;
    const trim = h.from > 0 || h.to < h.full ? `atrim=start=${(h.from / 1000).toFixed(3)}:end=${(h.to / 1000).toFixed(3)},asetpts=PTS-STARTPTS,` : "";
    lines.push(`ffmpeg -nostdin -y -v error -i scene_${i + 1}.wav -af "${trim}aresample=48000,apad=pad_dur=${(pad / 1000).toFixed(3)}" -ac 2 voice_${i + 1}.wav`);
    voiceList.push(`file 'voice_${i + 1}.wav'`);
  });
  writeFileSync(path.join(jobDir, "voice.txt"), `${voiceList.join("\n")}\n`);

  // 3. Captions over the whole video: glued punctuation, popping groups, strong words big.
  const all: Array<{ start: number; end: number; text: string }> = [];
  for (const w of sceneWords) for (const g of groupWords(w, f.capWords)) all.push({ start: g[0]!.start, end: g.at(-1)!.end, text: g.map((x) => x.word).join(" ") });
  // 4. Scene 1's heading is the hook: big, from the first frame, held for the scene's first sentence or so.
  //    Later headings stay up for their whole scene as a smaller title, so text never flashes past.
  const hookLines = wrap(scenes[0]?.heading ?? "", f.hookWrap).slice(0, 3);
  const headings = hookLines.length && hookLines[0] ? [{ lines: hookLines, startMs: 0, endMs: Math.min(sceneMs[0]! - 150, Math.max(2200, Math.min(3800, speech[0] ?? 2200))) }] : [];
  const chapters = scenes.slice(1).map((sc, k) => {
    const i = k + 1;
    return { lines: balanced(sc.heading, Math.round(f.hookWrap * 1.5)), startMs: sceneStarts[i]!, endMs: sceneStarts[i]! + sceneMs[i]! - 120 };
  }).filter((h) => h.lines.length && h.lines[0]);
  const caps = popCaptions(words, { w: f.w, h: f.h, x: Math.round(f.w / 2), y: f.capY, size: Math.round(f.capSize * 1.4), theme, endMs: total, starred });
  const heads = headingEvents(headings, { x: Math.round(f.w / 2), y: f.hookY, size: Math.round(f.hookSize * 1.25), theme });
  const chaps = headingEvents(chapters, { x: Math.round(f.w / 2), y: f.hookY, size: Math.round(f.hookSize * 0.8), theme, style: "Chap" });
  const styleLines = `${heads.split("\n")[0]}\n${chaps.split("\n")[0]}`;
  const events = [...heads.split("\n").slice(1), ...chaps.split("\n").slice(1)].filter(Boolean).join("\n");
  writeFileSync(path.join(jobDir, "captions.ass"), caps.replace("\n[Events]", `\n${styleLines}\n\n[Events]`) + `${events}\n`);
  // The heavy display fonts travel with the job, since the renderer has no network.
  mkdirSync(path.join(jobDir, "fonts"), { recursive: true });
  if (existsSync(FONTS_DIR)) for (const fn of readdirSync(FONTS_DIR).filter((x) => x.endsWith(".ttf"))) copyFileSync(path.join(FONTS_DIR, fn), path.join(jobDir, "fonts", fn));
  // A small shake on strong words (at most 12), so they hit.
  const hits = words.filter((w) => isStrong(w.word, starred)).slice(0, 12).map((w) => w.start / 1000);
  const shakeOn = hits.length ? hits.map((h) => `between(t,${h.toFixed(2)},${(h + 0.22).toFixed(2)})`).join("+") : "0";
  const shake = `scale=${f.w + 40}:${f.h + 72},crop=${f.w}:${f.h}:x='20+(${shakeOn})*14*sin(t*97)':y='36+(${shakeOn})*10*cos(t*83)'`;
  writeFileSync(path.join(jobDir, "video.graph"), `[0:v]${shake},ass=captions.ass:fontsdir=fonts,format=yuv420p[v]`);

  // Sound design: a hit at the very start, a whoosh into each new scene, a soft pop on strong words.
  const sfx: Array<{ file: string; atMs: number }> = [{ file: "sfx_hit.wav", atMs: 0 }];
  sceneStarts.slice(1).forEach((st) => sfx.push({ file: "sfx_whoosh.wav", atMs: Math.max(0, st - 260) }));
  for (const h of hits.slice(0, 8)) sfx.push({ file: "sfx_pop.wav", atMs: Math.round(h * 1000) });
  // The story look: the director's shots, cut on clause ends and strong words. A whoosh into every other shot.
  const storyPlan = (() => { try { return JSON.parse(readFileSync(path.join(jobDir, "story.json"), "utf8")) as StoryPlan[]; } catch { return null; } })();
  const story = cartoon && storyPlan ? storyShots(storyPlan, words, sceneStarts, total, starred) : null;
  if (story) story.slice(1).forEach((sh, i) => { if (i % 2 === 0 && !sceneStarts.some((st) => Math.abs(st - sh.start) < 400)) sfx.push({ file: "sfx_whoosh.wav", atMs: Math.max(0, sh.start - 200) }); });
  // The cartoon: a whoosh on each camera change inside a scene, and each prop arrives with its own sound.
  const acts: Act[] = cartoon && !story ? planActs(words, total) : [];
  if (cartoon && !story) {
    acts.slice(1).forEach((a, k) => {
      if (a.shot !== acts[k]!.shot && !sceneStarts.some((st) => Math.abs(st - a.start) < 400)) sfx.push({ file: "sfx_whoosh.wav", atMs: Math.max(0, a.start - 200) });
    });
    for (const a of acts.filter((x) => x.prop).slice(0, 14)) {
      const file = PROP_SFX[a.prop!];
      if (file) sfx.push({ file, atMs: a.start + 130 });
    }
  }
  writeFileSync(path.join(jobDir, "sfx.graph"), `${sfx.map((x, i) => `[${i + 1}:a]adelay=${x.atMs}|${x.atMs}[s${i}]`).join(";")};[0:a]${sfx.map((_, i) => `[s${i}]`).join("")}amix=inputs=${sfx.length + 1}:normalize=0:duration=first[a]`);
  // 5. Join, add the picture's text, then two soundtracks: with music (YouTube) and voice only (add a trending sound in the app).
  const music = (() => { try { readFileSync(path.join(jobDir, "music.audio")); return true; } catch { return false; } })();
  writeFileSync(path.join(jobDir, "final.graph"), finalAudioGraph(total / 1000, music));
  const secs = (total / 1000).toFixed(3);
  const finish: string[] = [];
  const picture: string[] = [];
  // The cartoon has no footage: a plain moving backdrop stands in for it in the fallback edit.
  lines.push(cartoon
    ? `ffmpeg -nostdin -y -v error -f lavfi -i "gradients=s=${f.w}x${f.h}:c0=${theme.top.replace("#", "0x")}:c1=${theme.bottom.replace("#", "0x")}:x0=0:y0=0:x1=${f.w}:y1=${f.h}:speed=0.02:r=30:d=${(total / 1000).toFixed(3)}" -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p joined.mp4`
    : "ffmpeg -nostdin -y -v error -f concat -safe 0 -i shots.txt -c copy joined.mp4",
    "ffmpeg -nostdin -y -v error -f concat -safe 0 -i voice.txt -c pcm_s16le voice_dry.wav",
    // The sound effects are made here from noise and tones (no files to license), then mixed under the voice.
    "ffmpeg -nostdin -y -v error -f lavfi -i \"anoisesrc=color=pink:duration=0.5:amplitude=0.5:sample_rate=48000\" -af \"highpass=f=500,lowpass=f=7000,afade=t=in:d=0.32:curve=exp,afade=t=out:st=0.32:d=0.18,volume=0.55\" -ac 2 sfx_whoosh.wav",
    "ffmpeg -nostdin -y -v error -f lavfi -i \"sine=frequency=55:duration=0.4:sample_rate=48000\" -f lavfi -i \"anoisesrc=color=brown:duration=0.12:amplitude=0.6:sample_rate=48000\" -filter_complex \"[0:a]volume=1.6,afade=t=out:d=0.4[b];[1:a]afade=t=out:d=0.12[n];[b][n]amix=inputs=2:normalize=0:duration=longest\" -ac 2 sfx_hit.wav",
    "ffmpeg -nostdin -y -v error -f lavfi -i \"sine=frequency=1200:duration=0.07:sample_rate=48000\" -af \"afade=t=out:d=0.07,volume=0.18\" -ac 2 sfx_pop.wav",
    ...[...new Set(sfx.map((x) => x.file))].filter((x) => SFX_MAKE[x]).map((x) => SFX_MAKE[x]!),
    `ffmpeg -nostdin -y -v error -i voice_dry.wav ${sfx.map((x) => `-i ${x.file} `).join("")}-filter_complex_script sfx.graph -map "[a]" -c:a pcm_s16le voice.wav`,
  );
  // The picture: the creator edit (Remotion, rowjow-editor image) draws picture.mp4 between prep.sh and
  // finish.sh; picture.sh is the plain FFmpeg captions, used when the editor is not there or fails.
  picture.push(
    `ffmpeg -nostdin -y -v error -i joined.mp4 -filter_complex_script video.graph -map "[v]" -t ${secs} -c:v libx264 -preset veryfast -crf 19 -r 30 picture.mp4`,
  );
  finish.push(
    // Input order matches finalAudioGraph: voice is [0:a], music [1:a], picture last.
    `ffmpeg -nostdin -y -v error -i voice.wav ${music ? "-stream_loop -1 -i music.audio " : ""}-i picture.mp4 -filter_complex_script final.graph -map ${music ? 2 : 1}:v -map "[a]" -c:v copy -c:a aac -b:a 160k -ar 48000 -ac 2 -t ${secs} -movflags +faststart video.mp4`,
    `ffmpeg -nostdin -y -v error -i voice.wav -i picture.mp4 -filter_complex "[0:a]${LOUDNESS},aresample=48000[a]" -map 1:v -map "[a]" -c:v copy -c:a aac -b:a 160k -ar 48000 -ac 2 -t ${secs} -movflags +faststart video_voice_only.mp4`,
    // Quality pass: loudness (EBU R128), black frames and frozen frames, written for the Town to read.
    "ffmpeg -nostdin -hide_banner -i video.mp4 -vf \"blackdetect=d=0.4:pix_th=0.08,freezedetect=n=0.003:d=1.2\" -af ebur128 -f null - 2> quality.log || true",
    // A story's own clips (shot_<scene>_<shot>.mp4) stay, so the edit can be drawn again without making them again.
    "rm -rf shot_[0-9].mp4 shot_[0-9][0-9].mp4 shot_[0-9][0-9][0-9].mp4 shot_*.graph joined.mp4 picture.mp4 voice_*.wav voice.wav sfx_*.wav fonts",
    "echo rendered",
  );
  writeFileSync(path.join(jobDir, "prep.sh"), `${lines.join("\n")}\n`);
  writeFileSync(path.join(jobDir, "picture.sh"), `${["set -e", "cd /job", ...picture].join("\n")}\n`);
  writeFileSync(path.join(jobDir, "finish.sh"), `${["set -e", "cd /job", "test -s picture.mp4", ...finish].join("\n")}\n`);
  writeFileSync(path.join(jobDir, "render.sh"), `${[...lines, ...picture, ...finish].join("\n")}\n`);
  // The cartoon's acts double as its shots: the camera changes on each one.
  if (story) shots = story.map((x, i) => ({ scene: 1 + Math.max(0, sceneStarts.findLastIndex((st) => st <= x.start)), clip: 0, startMs: x.start, durMs: x.end - x.start, offsetMs: 0, zoom: 1, move: i === 0 ? "slam" : "push" }));
  else if (cartoon) shots = acts.map((a, i) => ({ scene: 1 + Math.max(0, sceneStarts.findLastIndex((st) => st <= a.start)), clip: 0, startMs: a.start, durMs: a.end - a.start, offsetMs: 0, zoom: 1, move: i === 0 ? "slam" : "push" }));
  const mouth: number[] = [];
  if (cartoon) heard.forEach((h, i) => {
    const at = Math.round((sceneStarts[i]! / 1000) * 30);
    while (mouth.length < at) mouth.push(0);
    mouth.push(...h.mouth);
  });
  writeFileSync(path.join(jobDir, "edit.json"), JSON.stringify(editProps({
    ...(story ? { style: "story" as const, story, ...storyText(storyPlan!, story, sceneStarts, STORY_TITLE_MS) } : cartoon ? drawnLook(jobDir) : { style: "footage" as const }), acts, mouth,
    f, theme, total, words, starred, sceneStarts, sceneMs, beats,
    hook: headings[0] ? { lines: hookFit(scenes[0]!.heading, f.hookWrap), end: headings[0].endMs } : { lines: [], end: 0 },
    chapters: chapters.map((c, k) => ({ n: k + 2, lines: c.lines, start: c.startMs, end: c.endMs })),
  })));
  writeFileSync(path.join(jobDir, "captions.srt"), srt(all));
  writeFileSync(path.join(jobDir, "shots.json"), JSON.stringify(shots));
  return { durationMs: total, timings: sceneMs.map((d, i) => ({ index: i + 1, durationMs: d })), shots, allCaptions: srt(all) };
}

/** `must`: the video goes back when this fails, whatever the score. */
export interface QualityCheck { name: string; ok: boolean; detail: string; weight: number; must?: boolean }
export interface Quality { score: number; pass: boolean; checks: QualityCheck[] }
/** Below this, or with a must-pass check failed, the video goes back before joe sees it. */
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
export function qualityGate(p: {
  shots: Shot[]; durationMs: number; hook: string; log: string; width: number; height: number;
  /** Where the captions and the hook sit, for the apps' covered borders. Left out: not checked (counts as clear). */
  layout?: { capY: number; capSize: number; hookY: number; hookSize: number };
  /** The music's beats in ms. Left out or empty: no music grid, nothing to land on. */
  beatsMs?: number[];
}): Quality {
  const m = parseQualityLog(p.log);
  const secs = p.durationMs / 1000;
  const firstCut = p.shots[1]?.startMs ?? p.durationMs;
  const cutsPer10 = secs ? ((p.shots.length - 1) / secs) * 10 : 0;
  const longest = Math.max(0, ...p.shots.map((s) => s.durMs));
  const L = p.layout;
  // The pop captions are drawn 1.4x capSize and the headings 1.25x hookSize (edit.ts), centred on their y.
  const covered = L ? intoCovered([
    { name: "captions", top: L.capY - L.capSize * 1.4 * 0.6, bottom: L.capY + L.capSize * 1.4 * 0.6 },
    { name: "hook", top: L.hookY - L.hookSize * 1.25 * 0.6, bottom: L.hookY + L.hookSize * 1.25 * 0.6 },
  ], p.height) : [];
  const beat = p.beatsMs?.length ? cutsOnBeat(p.shots.slice(1).map((s) => s.startMs), p.beatsMs) : null;
  const checks: QualityCheck[] = [
    { name: "length", weight: 10, ok: secs >= 10 && secs <= 60, detail: `${secs.toFixed(1)} s (10 to 60)` },
    { name: "first cut", weight: 15, ok: firstCut <= EDIT.firstCutMs + 1, detail: `${(firstCut / 1000).toFixed(1)} s (by ${EDIT.firstCutMs / 1000} s)` },
    { name: "pace", weight: 15, ok: cutsPer10 >= 4, detail: `${cutsPer10.toFixed(1)} cuts per 10 s (4 or more)` },
    { name: "no long shot", weight: 5, ok: longest <= 3500, detail: `longest shot ${(longest / 1000).toFixed(1)} s (3.5 at most)` },
    { name: "hook", weight: 10, must: true, ok: p.hook.trim().length > 0 && p.hook.trim().length <= 40, detail: `${p.hook.trim().length} characters (1 to 40)` },
    { name: "full HD vertical", weight: 10, must: true, ok: p.width === 1080 && p.height === 1920, detail: `${p.width}x${p.height}` },
    { name: "loudness", weight: 10, must: true, ok: m.lufs !== null && m.lufs >= -16 && m.lufs <= -12, detail: m.lufs === null ? "not measured" : `${m.lufs} LUFS (-16 to -12)` },
    { name: "no black frames", weight: 10, ok: !/Integrated loudness/.test(p.log) ? false : m.blackS === 0, detail: `${m.blackS} s black` },
    { name: "no frozen picture", weight: 5, ok: !/Integrated loudness/.test(p.log) ? false : m.frozenS === 0, detail: `${m.frozenS} s frozen` },
    { name: "clear of the apps' buttons", weight: 5, must: true, ok: covered.length === 0, detail: !L ? "layout not given" : covered.length ? covered.join("; ") : `captions and hook clear of ${CHANNEL_PLATFORMS.join(" and ")}` },
    { name: "cuts on the beat", weight: 5, ok: !beat || beat.cuts === 0 || beat.on * 2 >= beat.cuts, detail: beat ? `${beat.on} of ${beat.cuts} cuts within 60 ms of a beat (half or more)` : "no music beats" },
  ];
  const score = 100 - checks.filter((c) => !c.ok).reduce((s, c) => s + c.weight, 0);
  return { score, pass: score >= QUALITY_BAR && checks.every((c) => !c.must || c.ok), checks };
}
