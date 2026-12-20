/**
 * What the Town hands the editor (edit.json in the job folder). Every value is
 * written by the Town from the checked script and the measured audio; the
 * editor only draws it.
 */
export interface EditWord { word: string; start: number; end: number; strong: boolean }
export interface EditNumber { text: string; value: number; prefix: string; suffix: string; decimals: number; start: number; end: number }
export interface EditChapter { n: number; lines: string[]; start: number; end: number }
export type EditProps = {
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  /** The cut footage (graded, moving shots, joined), in the job folder. */
  video: string;
  accent: string;
  text: string;
  hook: { lines: string[]; end: number };
  chapters: EditChapter[];
  words: EditWord[];
  numbers: EditNumber[];
  /** Where each scene starts, ms. */
  sceneStarts: number[];
  /** Music beats, ms (empty without music). */
  beats: number[];
  /** Caption baseline (centre of the caption line), px. */
  captionY: number;
  /** Top of the titles, px. */
  titleY: number;
};

export const SAMPLE: EditProps = {
  width: 1080, height: 1920, fps: 30, durationMs: 6000, video: "joined.mp4", accent: "#ffd36b", text: "#ffffff",
  hook: { lines: ["STOP LOSING", "MONEY LIKE THIS"], end: 2500 },
  chapters: [{ n: 2, lines: ["MOST TRADERS", "BET TOO BIG"], start: 3200, end: 6000 }],
  words: [
    { word: "90%", start: 0, end: 600, strong: true }, { word: "of", start: 600, end: 750, strong: false }, { word: "traders", start: 750, end: 1200, strong: false },
    { word: "blow", start: 1200, end: 1500, strong: true }, { word: "their", start: 1500, end: 1700, strong: false }, { word: "account.", start: 1700, end: 2300, strong: false },
  ],
  numbers: [{ text: "90%", value: 90, prefix: "", suffix: "%", decimals: 0, start: 0, end: 1500 }],
  sceneStarts: [0, 3200], beats: [], captionY: 1340, titleY: 560,
};
