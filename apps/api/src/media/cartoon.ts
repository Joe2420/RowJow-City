import type { Word } from "./style.js";

/**
 * The cartoon edit (joe, 20 Dec 2026: "I hate the images, make real animations
 * with characters", "like a real video producing company"). Rowjow, the
 * Town's mascot, acts the script out: every clause is one "act" with a pose,
 * a prop that shows what is said, and a camera shot. All of it is chosen here
 * from the script's own words; the editor only draws it.
 */

export type Act = { start: number; end: number; pose: string; prop: string | null; shot: "wide" | "close" | "prop"; side: 1 | -1; mood: "bad" | "good" | "neutral" };

const has = (text: string, words: string[]) => words.some((w) => new RegExp(`\\b${w}`, "i").test(text));
const BAD = ["los", "blow", "blew", "crash", "fail", "wipe", "broke", "mistake", "wrong", "bad", "panic", "liquidat", "drawdown", "debt", "scam", "trap", "red", "dump", "fear", "greed", "gambl", "revenge", "burn"];
const GOOD = ["win", "profit", "rich", "gain", "grow", "success", "green", "free", "pump", "moon", "save", "keep", "stay", "best", "easy", "smart", "consisten"];
const RULE = ["never", "stop", "don't", "dont", "rule", "must", "always", "only", "avoid", "need", "should"];

/** Which picture tells this clause best, from its words. */
export function propFor(text: string, mood: Act["mood"]): string | null {
  if (/%|percent/i.test(text)) return "percent";
  if (has(text, ["stop.?loss", "protect", "safe", "shield", "insur", "risk management"])) return "shield";
  if (has(text, ["candle", "chart", "market", "price", "trade", "setup", "breakout", "trend", "stock", "crypto", "bitcoin"])) return mood === "good" ? "chartUp" : mood === "bad" ? "chartDown" : "chart";
  if (has(text, ["money", "cash", "account", "dollar", "euro", "pay", "income", "\\$", "€", "capital", "salary"])) return mood === "bad" ? "moneyFly" : "money";
  if (has(text, ["risk", "danger", "warning", "careful", "never", "stop"])) return "warning";
  if (has(text, ["year", "month", "week", "day", "calendar"])) return "calendar";
  if (has(text, ["time", "minute", "hour", "fast", "quick", "wait", "patien"])) return "clock";
  if (has(text, ["habit", "brain", "mind", "think", "learn", "psycholog", "emotion", "discipline"])) return "brain";
  if (has(text, ["goal", "target", "aim", "plan", "focus"])) return "target";
  if (has(text, ["grow", "rocket", "moon", "scale", "fly", "boost"])) return "rocket";
  if (mood === "bad") return "chartDown";
  if (mood === "good") return "chartUp";
  return null;
}

export function moodFor(text: string): Act["mood"] {
  const b = BAD.filter((w) => has(text, [w])).length;
  const g = GOOD.filter((w) => has(text, [w])).length;
  return b > g ? "bad" : g > b ? "good" : "neutral";
}

export function poseFor(text: string, mood: Act["mood"], n: number): string {
  if (/\?\s*$/.test(text) || has(text, ["why", "how", "what if", "wonder"])) return "think";
  if (mood === "bad") return n % 2 ? "sad" : "panic";
  if (mood === "good") return "win";
  if (has(text, RULE)) return n % 2 ? "serious" : "point";
  if (has(text, ["here", "this", "that", "look", "one"])) return "point";
  return ["talk", "explain", "shrug", "talk"][n % 4]!;
}

/**
 * Acts: clauses of about 1 to 2.3 seconds. Each gets a pose, a prop and a shot; shots cycle
 * wide, close, prop so the camera changes every couple of seconds, and the mascot
 * changes sides on wide shots.
 */
export function planActs(words: Word[], total: number, minMs = 1000, maxMs = 2300): Act[] {
  // Clauses first; a long clause is cut into even parts; a short one joins the clause before it.
  const clauses: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) { cur.push(w); if (/[.!?,;:]$/.test(w.word)) { clauses.push(cur); cur = []; } }
  if (cur.length) clauses.push(cur);
  const groups: Word[][] = [];
  for (const c of clauses) {
    const len = c.at(-1)!.end - c[0]!.start;
    const parts = Math.min(c.length, Math.max(1, Math.ceil(len / maxMs)));
    for (let k = 0; k < parts; k++) groups.push(c.slice(Math.round((k * c.length) / parts), Math.round(((k + 1) * c.length) / parts)));
  }
  for (let k = groups.length - 1; k > 0; k--) {
    const g = groups[k]!;
    if (g.at(-1)!.end - g[0]!.start < minMs) { groups[k - 1]!.push(...g); groups.splice(k, 1); }
  }
  let side: 1 | -1 = 1;
  const acts: Act[] = groups.map((g, i) => {
    const text = g.map((w) => w.word).join(" ");
    const mood = moodFor(text);
    const prop = propFor(text, mood);
    const shot: Act["shot"] = i === 0 ? "close" : prop && i % 3 === 2 ? "prop" : i % 3 === 1 ? "close" : "wide";
    if (shot === "wide") side = side === 1 ? -1 : 1;
    return { start: i === 0 ? 0 : g[0]!.start, end: g.at(-1)!.end, pose: poseFor(text, mood, i), prop, shot, side, mood };
  });
  // Acts follow each other with no gaps: each lasts until the next begins.
  acts.forEach((a, i) => { a.end = i + 1 < acts.length ? acts[i + 1]!.start : total; });
  return acts;
}

/** How open the mouth is at each frame (0..1), from the voice's loudness. */
export function mouthTrack(samples: Float32Array, rate: number, fromMs: number, toMs: number, fps = 30): number[] {
  const step = rate / fps;
  const a = Math.floor((fromMs / 1000) * rate);
  const b = Math.min(samples.length, Math.floor((toMs / 1000) * rate));
  const rms: number[] = [];
  for (let p = a; p < b; p += step) {
    let s = 0;
    let n = 0;
    for (let k = Math.floor(p); k < Math.min(b, Math.floor(p + step)); k++) { s += samples[k]! * samples[k]!; n++; }
    rms.push(Math.sqrt(s / Math.max(1, n)));
  }
  const sorted = [...rms].sort((x, y) => x - y);
  const top = sorted[Math.floor(sorted.length * 0.9)] || 1;
  return rms.map((r) => Math.round(Math.min(1, Math.max(0, (r / top - 0.12) / 0.88)) * 100) / 100);
}
