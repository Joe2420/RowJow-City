import type { Word } from "./style.js";

/**
 * The cartoon edit (joe, 20 Dec 2026: "I hate the images, make real animations
 * with characters", "like a real video producing company"). Rowjow, the
 * Town's mascot, acts the script out: every clause is one "act" with a pose,
 * a prop that shows what is said, and a camera shot. All of it is chosen here
 * from the script's own words; the editor only draws it.
 */

export type Act = { start: number; end: number; pose: string; prop: string | null; shot: "wide" | "close" | "prop"; side: 1 | -1; mood: "bad" | "good" | "neutral"; label?: string | null };

const has = (text: string, words: string[]) => words.some((w) => new RegExp(`\\b${w}`, "i").test(text));
const BAD = ["los", "blow", "blew", "crash", "fail", "wipe", "broke", "mistake", "wrong", "bad", "panic", "liquidat", "drawdown", "debt", "scam", "trap", "red", "dump", "fear", "greed", "gambl", "revenge", "burn"];
const GOOD = ["win", "profit", "rich", "gain", "grow", "success", "green", "free", "pump", "moon", "save", "keep", "stay", "best", "easy", "smart", "consisten"];
const RULE = ["never", "stop", "don't", "dont", "rule", "must", "always", "only", "avoid", "need", "should"];

/**
 * Which picture shows what this clause actually says (joe, 21 Dec: the pictures "do not represent the
 * stated facts at all"). Specific things first (a sum of money, a racing heart, breathing, a notebook),
 * then general ones (a chart, a warning). Charts are only used when the words are about the market.
 */
export function propFor(text: string, mood: Act["mood"]): string | null {
  if (/[$€£]\s?\d|\d\s?[$€£]|\b\d[\d,.]*\s?(dollars?|euros?|bucks)\b/i.test(text)) return mood === "bad" || has(text, ["los", "lost", "cost", "fee", "pay"]) ? "moneyFly" : "money";
  if (/%|percent/i.test(text)) return "percent";
  if (has(text, ["heart", "pulse", "races", "racing", "pound"])) return "heart";
  if (has(text, ["breath", "breathe", "inhale", "exhale"])) return "breath";
  if (has(text, ["write", "jot", "journal", "note", "notebook", "diary", "log"])) return "notebook";
  if (has(text, ["trapped", "stuck", "cage", "prison"])) return "cage";
  if (has(text, ["urge", "fight", "resist", "don't", "dont", "never", "stop"]) && !has(text, ["stop.?loss"])) return "stopHand";
  if (has(text, ["plan", "rule", "checklist", "follow", "stick", "process"])) return "checklist";
  if (has(text, ["clear", "clarity", "chaos", "calm", "focus", "mind", "head"])) return "brainClear";
  if (has(text, ["learn", "lesson", "data", "idea", "insight", "lightbulb"])) return "bulb";
  if (has(text, ["comment", "follow", "share", "subscribe", "tell us"])) return "comment";
  if (has(text, ["stop.?loss", "protect", "safe", "shield", "insur", "risk management"])) return "shield";
  if (has(text, ["candle", "chart", "market", "price", "trade", "breakout", "trend", "stock", "crypto", "bitcoin"])) return mood === "good" ? "chartUp" : mood === "bad" ? "chartDown" : "chart";
  if (has(text, ["money", "cash", "account", "capital", "salary", "income"])) return mood === "bad" ? "moneyFly" : "money";
  if (has(text, ["win", "profit", "success", "trophy", "best"])) return "trophy";
  if (has(text, ["risk", "danger", "warning", "careful"])) return "warning";
  if (has(text, ["year", "month", "week", "day", "calendar", "today"])) return "calendar";
  if (has(text, ["time", "minute", "hour", "fast", "quick", "wait", "patien", "moment"])) return "clock";
  if (has(text, ["habit", "brain", "think", "psycholog", "emotion", "discipline", "fear", "greed"])) return "brain";
  if (has(text, ["goal", "target", "aim"])) return "target";
  if (has(text, ["grow", "rocket", "moon", "scale", "boost"])) return "rocket";
  return null;
}

const NUMBER_WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", twenty: "20", hundred: "100" };

/** The fact written on the picture: the sum, the percentage or the count the voice says ("−$200", "1%", "×5"). */
export function labelFor(text: string, prop: string | null, mood: Act["mood"]): string | null {
  const money = text.match(/([$€£])\s?(\d[\d,.]*\s?[kmb]?)|(\d[\d,.]*\s?[kmb]?)\s?([$€£])|\b(\d[\d,.]*)\s?(dollars?|euros?|bucks)\b/i);
  if (money) {
    const sym = money[1] ?? money[4] ?? (/euro/i.test(money[6] ?? "") ? "€" : "$");
    const n = (money[2] ?? money[3] ?? money[5] ?? "").replace(/[,.]$/, "").trim();
    const minus = prop === "moneyFly" || mood === "bad";
    return `${minus ? "−" : ""}${sym}${n}`;
  }
  const pct = text.match(/(\d[\d.]*)\s?(%|percent)/i);
  if (pct) return `${pct[1]}%`;
  const count = text.toLowerCase().match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|hundred)\s+(deep\s+)?(breaths?|trades?|rules?|minutes?|seconds?|days?|weeks?|times|steps?|losses|mistakes?)\b/);
  if (count) return `${NUMBER_WORDS[count[1]!] ?? count[1]} ${count[3]!.toUpperCase()}`;
  return null;
}

export function moodFor(text: string): Act["mood"] {
  const b = BAD.filter((w) => has(text, [w])).length;
  const g = GOOD.filter((w) => has(text, [w])).length;
  return b > g ? "bad" : g > b ? "good" : "neutral";
}

/**
 * How the character acts the clause. Big reactions only where the words carry them: panic for real fear
 * (a racing heart, feeling trapped), not for "what went wrong" (joe, 21 Dec: on "write it down" the
 * mascot looked like he had a stroke).
 */
export function poseFor(text: string, mood: Act["mood"], n: number): string {
  if (has(text, ["write", "jot", "journal", "note"])) return "write";
  if (has(text, ["breath", "breathe", "inhale", "relax"])) return "breathe";
  if (has(text, ["calm", "chill", "easy", "slow down"])) return "calm";
  if (has(text, ["panic", "scared", "terrif", "races", "racing", "trapped", "freak"])) return "panic";
  if (has(text, ["urge", "fight", "resist", "don't", "dont", "never", "stop"])) return "stop";
  if (/\?\s*$/.test(text) || has(text, ["why", "what if", "wonder"])) return "think";
  if (has(text, ["comment", "follow", "you"]) && n > 0 && has(text, ["comment", "follow"])) return "point";
  if (mood === "bad") return n % 2 ? "sad" : "facepalm";
  if (mood === "good") return "win";
  if (has(text, RULE)) return n % 2 ? "serious" : "point";
  if (has(text, ["here", "this", "that", "look", "one"])) return "point";
  return ["talk", "explain", "talk", "count"][n % 4]!;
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
    const label = labelFor(text, prop, mood);
    // A fact with a number gets the big picture shot; otherwise shots cycle wide, close, picture.
    const shot: Act["shot"] = i === 0 ? "close" : prop && (label || i % 3 === 2) ? "prop" : i % 3 === 1 ? "close" : "wide";
    if (shot === "wide") side = side === 1 ? -1 : 1;
    return { start: i === 0 ? 0 : g[0]!.start, end: g.at(-1)!.end, pose: poseFor(text, mood, i), prop, shot, side, mood, label };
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
