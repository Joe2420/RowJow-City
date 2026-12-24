/**
 * What the Town hands the editor (edit.json in the job folder). Every value is
 * written by the Town from the checked script and the measured audio; the
 * editor only draws it.
 */
export interface EditWord { word: string; start: number; end: number; strong: boolean }
export interface EditNumber { text: string; value: number; prefix: string; suffix: string; decimals: number; start: number; end: number }
export interface EditAct { start: number; end: number; pose: string; prop: string | null; shot: "wide" | "close" | "prop"; side: 1 | -1; mood: "bad" | "good" | "neutral"; label?: string | null }
export interface EditChapter { n: number; lines: string[]; start: number; end: number }
/** Text colours taken from the shot's own picture. accent: the colour block; ink: words on it; text and outline: words on the picture. */
export interface EditPalette { accent: string; ink: string; text: string; outline: string }
/** clip: the animated shot (without one the still gets a camera move). punchAt: jump cut closer to focus (the face), ms. */
export interface EditShot { start: number; end: number; image: string; camera: string; clip?: string; clipMs?: number; palette?: EditPalette; punchAt?: number; focus?: { x: number; y: number } }
export type EditProps = {
  /** "footage": stock clips cut by FFmpeg; "cartoon": Rowjow acts the script out. */
  style: "footage" | "cartoon" | "kinetic" | "sketch" | "studio" | "story";
  /** The story look: one AI picture per shot (job-folder file), shown from start to end with a camera move. */
  story?: EditShot[];
  /** Where the big words start (fraction of the height) while each shot is up: under the face. */
  places?: Array<{ start: number; end: number; wordsTop: number }>;
  /** Scene headings in the story look: a calm place off the face, in a style that suits the picture. */
  titles?: Array<{ start: number; end: number; top: number; height: number; style: "band" | "outline" | "neon" }>;
  /** The character in the drawn looks: Rowjow (default) or one of the heroes. */
  hero?: "rowjow" | "byte" | "bull" | "spook";
  acts: EditAct[];
  /** Mouth openness per frame (0..1), from the voice. */
  mouth: number[];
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
  style: "cartoon", mouth: [...Array(180)].map((_, i) => Math.abs(Math.sin(i / 2.3))),
  acts: [
    { start: 0, end: 1500, pose: "panic", prop: "chartDown", shot: "close", side: 1, mood: "bad" },
    { start: 1500, end: 3200, pose: "point", prop: "warning", shot: "wide", side: -1, mood: "neutral" },
    { start: 3200, end: 4600, pose: "serious", prop: "shield", shot: "prop", side: 1, mood: "neutral" },
    { start: 4600, end: 6000, pose: "win", prop: "chartUp", shot: "wide", side: 1, mood: "good" },
  ],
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
