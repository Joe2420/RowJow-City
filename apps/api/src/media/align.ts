import type { Word } from "./style.js";

/**
 * Caption timing from the voice itself (joe, 20 Dec 2026: the captions
 * "showed up without good timing"). The voice service's word timings drift
 * by about half a second per sentence, so the Town now reads where speech
 * really is in each scene's WAV: it finds the pauses the voice makes at
 * full stops and commas, pins the script's sentence and clause ends to
 * them, and spreads each clause's words by their length in syllables.
 * The captions show the script's own words ("90%", not "ninety percent").
 * No model is used; it is plain arithmetic on the audio.
 */

/** Mono samples in -1..1 from a PCM WAV (16-bit integer or 32-bit float). Null if the format is unknown. */
export function readPcm(buf: Buffer): { samples: Float32Array; rate: number } | null {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
  let off = 12;
  let fmt: { tag: number; ch: number; rate: number; bits: number } | null = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt ") fmt = { tag: buf.readUInt16LE(off + 8), ch: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22) };
    if (id === "data") {
      if (!fmt || !fmt.ch) return null;
      const bytes = Math.min(size, buf.length - off - 8);
      const step = (fmt.bits / 8) * fmt.ch;
      const n = Math.floor(bytes / step);
      const out = new Float32Array(n);
      const p = off + 8;
      const float = fmt.tag === 3 && fmt.bits === 32;
      if (!float && fmt.bits !== 16) return null;
      for (let i = 0; i < n; i++) out[i] = float ? buf.readFloatLE(p + i * step) : buf.readInt16LE(p + i * step) / 32768;
      return { samples: out, rate: fmt.rate };
    }
    off += 8 + size + (size % 2);
  }
  return null;
}

export interface Span { start: number; end: number }

/**
 * Where the voice speaks, in ms: 10 ms frames louder than a threshold set from the
 * loudest part of the scene, with gaps under 60 ms closed.
 */
export function speechSpans(samples: Float32Array, rate: number): Span[] {
  const hop = Math.max(1, Math.round(rate / 100));
  const db: number[] = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let s = 0;
    for (let k = i; k < i + hop; k++) s += samples[k]! * samples[k]!;
    db.push(10 * Math.log10(s / hop + 1e-12));
  }
  if (!db.length) return [];
  const sorted = [...db].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.95)]!;
  const thr = Math.max(-55, loud - 32);
  const spans: Span[] = [];
  let cur: Span | null = null;
  db.forEach((d, i) => {
    const t = i * 10;
    if (d > thr) {
      if (cur && t - cur.end <= 60) cur.end = t + 10;
      else { cur = { start: t, end: t + 10 }; spans.push(cur); }
    }
  });
  // Drop clicks shorter than 40 ms.
  return spans.filter((s) => s.end - s.start >= 40);
}

/** Rough syllable count: how long a word takes to say. Numbers and symbols are counted as spoken. */
export function syllables(word: string): number {
  const w = word.toLowerCase();
  let n = 0;
  const digits = w.replace(/[^0-9]/g, "");
  if (digits) n += Math.min(8, digits.length * 1.4 + 0.6);
  if (/%/.test(w)) n += 2;
  if (/[$€£]/.test(w)) n += 1.5;
  const letters = w.replace(/[^a-zà-ÿ]/g, "");
  if (letters) n += Math.max(1, (letters.match(/[aeiouyà-ÿ]+/g) ?? []).length - (/[^aeiou]e$/.test(letters) && letters.length > 3 ? 1 : 0));
  return Math.max(1, n);
}

const clauseEnd = (w: string) => /[.!?…,;:—–]["')\]]*$/.test(w);
const sentenceEnd = (w: string) => /[.!?…]["')\]]*$/.test(w);

/**
 * Times for the script's words over one scene's speech. Clause ends are pinned to the
 * pauses the voice makes (a full stop wants a longer pause than a comma); the words
 * of a clause share its time by syllables.
 */
/** Loudness per 10 ms frame (dB), lightly smoothed (30 ms): the dips are where words usually meet. */
export function energyDb(samples: Float32Array, rate: number): number[] {
  const hop = Math.max(1, Math.round(rate / 100));
  const db: number[] = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let s = 0;
    for (let k = i; k < i + hop; k++) s += samples[k]! * samples[k]!;
    db.push(10 * Math.log10(s / hop + 1e-12));
  }
  return db.map((_, i) => ((db[i - 1] ?? db[i]!) + db[i]! + (db[i + 1] ?? db[i]!)) / 3);
}

/**
 * Moves each word start inside a clause to the quietest moment near where the syllable count puts it
 * (within 90 ms), since that is where one word usually ends and the next begins. Keeps words in order,
 * each at least 60 ms long. Fixes the captions that ran a little behind the voice mid-sentence (joe, 21 Dec).
 */
export function snapToDips(words: Word[], db: number[], firstOfClause: boolean[]): Word[] {
  if (!db.length) return words;
  const out = words.map((w) => ({ ...w }));
  for (let i = 1; i < out.length; i++) {
    if (firstOfClause[i]) continue;
    const est = out[i]!.start;
    const lo = Math.max(out[i - 1]!.start + 60, est - 90);
    const hi = Math.min((out[i + 1]?.start ?? out[i]!.end) - 60, est + 90, out[i]!.end - 60);
    if (hi <= lo) continue;
    let best = est;
    let bestDb = Infinity;
    for (let t = Math.ceil(lo / 10) * 10; t <= hi; t += 10) {
      const d = (db[Math.round(t / 10)] ?? 0) + Math.abs(t - est) * 0.02; // a small pull back to the estimate
      if (d < bestDb) { bestDb = d; best = t; }
    }
    out[i]!.start = best;
    out[i - 1]!.end = best;
  }
  return out;
}

export function alignWords(text: string, spans: Span[], db: number[] = []): Word[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length || !spans.length) return [];
  const start = spans[0]!.start;
  const end = spans.at(-1)!.end;
  const pauses = spans.slice(1).map((s, i) => ({ start: spans[i]!.end, end: s.start })).filter((p) => p.end - p.start >= 90);
  // Clauses: runs of words ending in punctuation.
  const clauses: number[][] = [];
  let cur: number[] = [];
  words.forEach((w, i) => { cur.push(i); if (clauseEnd(w)) { clauses.push(cur); cur = []; } });
  if (cur.length) clauses.push(cur);
  const weight = (c: number[]) => c.reduce((n, i) => n + syllables(words[i]!), 0);
  // Pin each clause end to a pause, in order, near where it is expected.
  const bounds: Array<{ end: number; next: number }> = [];
  let t = start;
  let used = -1;
  for (let c = 0; c < clauses.length - 1; c++) {
    const left = clauses.slice(c).reduce((n, cl) => n + weight(cl), 0);
    const expect = t + ((end - t) * weight(clauses[c]!)) / left;
    const sent = sentenceEnd(words[clauses[c]!.at(-1)!]!);
    // A full stop's pause is easy to tell apart, so it may be looked for further away.
    const tol = sent ? Math.max(700, (end - start) * 0.3) : Math.max(450, (end - start) * 0.18);
    let best = -1;
    let bestScore = Infinity;
    pauses.forEach((p, k) => {
      if (k <= used) return;
      const mid = (p.start + p.end) / 2;
      const dist = Math.abs(mid - expect);
      if (dist > tol) return;
      // Full stops look for the longer pauses; a comma may have only a short one.
      const score = dist - (sent ? 2 : 0.5) * Math.min(400, p.end - p.start);
      if (score < bestScore) { bestScore = score; best = k; }
    });
    if (best >= 0) {
      used = best;
      bounds.push({ end: pauses[best]!.start, next: pauses[best]!.end });
      t = pauses[best]!.end;
    } else {
      bounds.push({ end: expect, next: expect });
      t = expect;
    }
  }
  const out: Word[] = [];
  const first: boolean[] = [];
  clauses.forEach((cl, c) => {
    const s0 = c === 0 ? start : bounds[c - 1]!.next;
    const e0 = c < bounds.length ? bounds[c]!.end : end;
    const total = weight(cl);
    let acc = 0;
    for (const i of cl) {
      const a = s0 + ((e0 - s0) * acc) / total;
      acc += syllables(words[i]!);
      first.push(i === cl[0]);
      out.push({ word: words[i]!, start: Math.round(a), end: Math.round(s0 + ((e0 - s0) * acc) / total) });
    }
  });
  return snapToDips(out, db, first);
}

/** Where to cut a scene's voice so no dead air is left before or after the words. */
export function trimRange(spans: Span[], lengthMs: number, lead = 60, tail = 120): { from: number; to: number } {
  if (!spans.length) return { from: 0, to: lengthMs };
  return { from: Math.max(0, spans[0]!.start - lead), to: Math.min(lengthMs, spans.at(-1)!.end + tail) };
}

/**
 * Captions locked to what speech-to-text actually heard (joe, 21 Dec: "voice to text is not synced").
 * The script's words keep their spelling; each takes the time of the heard word it matches (edit
 * distance on normalised words, so "$200" said as "200 dollars" still lines up). Unmatched script words
 * share the time between their matched neighbours.
 */
export function alignToHeard(script: string, heard: Array<{ word: string; start: number; end: number }>): Word[] {
  const words = script.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length || !heard.length) return [];
  const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, "");
  // Each script word may be said as several heard words ("$200" -> "200 dollars"): match on its first token.
  const a = words.map((w) => norm(spokenFirst(w)));
  const b = heard.map((h) => norm(h.word));
  const n = a.length, m = b.length;
  const cost = (i: number, j: number) => (a[i] === b[j] ? 0 : a[i] && b[j] && (a[i]!.startsWith(b[j]!) || b[j]!.startsWith(a[i]!)) ? 0.4 : 1);
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j * 0.6 : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 0.6, d[i - 1]![j - 1]! + cost(i - 1, j - 1));
  const match: Array<number | null> = Array(n).fill(null);
  for (let i = n, j = m; i > 0 && j > 0;) {
    if (d[i]![j] === d[i - 1]![j - 1]! + cost(i - 1, j - 1)) { if (cost(i - 1, j - 1) < 1) match[i - 1] = j - 1; i--; j--; }
    else if (d[i]![j] === d[i - 1]![j]! + 1) i--;
    else j--;
  }
  const out: Word[] = words.map((word, i) => {
    const j = match[i];
    if (j == null) return { word, start: -1, end: -1 };
    // A script word said as several heard words ends where the last of them ends.
    const nextJ = match.slice(i + 1).find((x) => x != null);
    const lastJ = nextJ != null ? Math.max(j, nextJ - 1) : j;
    return { word, start: heard[j]!.start, end: heard[Math.min(lastJ, j + 2)]!.end };
  });
  // Fill the gaps evenly between known neighbours.
  for (let i = 0; i < n; i++) {
    if (out[i]!.start >= 0) continue;
    let k = i; while (k < n && out[k]!.start < 0) k++;
    const from = i > 0 ? out[i - 1]!.end : heard[0]!.start;
    const to = k < n ? out[k]!.start : heard.at(-1)!.end;
    const step = Math.max(60, (to - from) / (k - i));
    for (let x = i; x < k; x++) out[x] = { word: out[x]!.word, start: Math.round(from + (x - i) * step), end: Math.round(from + (x - i + 1) * step) };
  }
  for (let i = 1; i < n; i++) if (out[i]!.start < out[i - 1]!.start) out[i] = { ...out[i]!, start: out[i - 1]!.start, end: Math.max(out[i]!.end, out[i - 1]!.start + 60) };
  return out;
}

function spokenFirst(w: string): string {
  const m = w.match(/^[$€£]?(\d[\d,.]*)/);
  return m ? m[1]!.replace(/[,.]$/, "") : w;
}
