import { readFileSync } from "node:fs";
import path from "node:path";
import { FILM_STYLE } from "./director.js";

/**
 * The studio's daily practice (joe, 21 Dec: "make the models create these videos on their own and get
 * better each day"). Each day one video is made with ONE setting changed from the current best (the
 * champion). The picture checker scores every shot and speech-to-text scores every voice take; if the
 * trial beats the champion's recent average by a clear margin, its setting becomes the new champion.
 * Nothing is paid for: every model runs on the owner's PC.
 */
export interface Tuning { steps: number; shift: number; style: number; voiceBoost: number }

export const DEFAULT_TUNING: Tuning = { steps: 8, shift: 3, style: 0, voiceBoost: 0 };

/** Picture styles to try; 0 is the house style. */
export const STYLES = [
  FILM_STYLE,
  "Still frame from a premium 2D animated film, bold clean ink outlines, rich cel shading, cinematic lighting with strong rim light, vivid saturated colors, expressive exaggerated acting, detailed painted background, vertical 9:16 frame with the subject in the upper two thirds, no watermark, no captions",
  "anime film key visual, crisp line art, dramatic cel shading, glowing highlights, painterly sky and background, dynamic pose, vertical 9:16 composition with the main subject in the upper two thirds and a calmer lower third, sharp focus, no subtitles, no watermark",
  "graphic-novel panel brought to life, thick ink lines, halftone textures, bold flat colors with strong spot color, high contrast, vertical 9:16 composition with the main subject in the upper two thirds and a calmer lower third, sharp focus, no subtitles, no watermark",
];

/** One knob at a time, in turn: day n tries knob n mod 4. */
const KNOBS: Array<(t: Tuning, day: number) => Tuning> = [
  (t, d) => ({ ...t, steps: t.steps === 8 ? (d % 2 ? 10 : 6) : 8 }),
  (t, d) => ({ ...t, shift: t.shift === 3 ? (d % 2 ? 4 : 2.5) : 3 }),
  (t, d) => ({ ...t, style: (t.style + 1 + (d % (STYLES.length - 1))) % STYLES.length }),
  (t, d) => ({ ...t, voiceBoost: Math.round((t.voiceBoost + (d % 2 ? 0.1 : -0.1)) * 10) / 10 }),
];

export function trialFor(champion: Tuning, day: number): { tuning: Tuning; knob: string } {
  const k = day % KNOBS.length;
  return { tuning: KNOBS[k]!(champion, Math.floor(day / KNOBS.length)), knob: ["steps", "shift", "style", "voiceBoost"][k]! };
}

/** One number per video: picture score (0-10) minus voice errors (word error rate x 10) minus unclear words (their share x 5). */
export function videoScore(pictureScores: number[], voiceWer: number[], unclearShare = 0): number {
  const pic = pictureScores.length ? pictureScores.reduce((a, b) => a + b, 0) / pictureScores.length : 5;
  const wer = voiceWer.length ? voiceWer.reduce((a, b) => a + b, 0) / voiceWer.length : 0;
  return Math.round((pic - wer * 10 - unclearShare * 5) * 100) / 100;
}

export interface PracticeDay { day: string; tuning: Tuning; knob: string; score: number; kept: boolean; topic: string; look: string; /** words not said clearly (since 23 Dec 2026) */ unclear?: string[]; words?: number }

/** The champion's scores to compare with. Days from before the word check have no unclear words in their score, so they count only while there is nothing newer. */
export function championScores(diary: readonly PracticeDay[]): number[] {
  const kept = diary.filter((d) => d.kept), checked = kept.filter((d) => d.unclear);
  return (checked.length ? checked : kept).map((d) => d.score);
}

/** The trial wins only if it beats the champion's last three scores on average by 0.3, so luck alone rarely flips it. */
export function keepTrial(trialScore: number, championScores: number[]): boolean {
  const recent = championScores.slice(-3);
  if (!recent.length) return trialScore > 0;
  return trialScore > recent.reduce((a, b) => a + b, 0) / recent.length + 0.3;
}

/** Evergreen topics for practice videos when no topic is given (none about trading, so the scripts vary). */
export const PRACTICE_TOPICS = [
  "Why you can't stop scrolling your phone at night",
  "Why Monday feels so heavy",
  "The two-minute rule that kills procrastination",
  "Why you remember embarrassing moments years later",
  "How to stop overthinking a text you sent",
  "Why your best ideas come in the shower",
  "The real reason you never finish side projects",
  "Why saying no makes people respect you more",
];

/** Where the practice keeps the champion settings and its diary, under the videos folder. */
export const practiceDir = (mediaDir: string) => path.join(mediaDir, "studio-practice");

/** The current best settings (read on every video, so a new champion is used without a restart). */
export function readChampion(mediaDir: string): Tuning {
  try { return { ...DEFAULT_TUNING, ...(JSON.parse(readFileSync(path.join(practiceDir(mediaDir), "champion.json"), "utf8")) as Partial<Tuning>) }; } catch { return DEFAULT_TUNING; }
}
