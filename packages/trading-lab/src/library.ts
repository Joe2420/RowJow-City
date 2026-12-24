/**
 * The strategy library: strategies the backtest agent keeps, tests, approves
 * and rejects by itself. A strategy here is a recipe (data, never code): one
 * entry block, an optional filter block and an exit (ATR stop, reward-to-risk
 * target, time limit). New recipes come from three places:
 * - the catalog: well-known strategies from trading literature, written once
 *   as recipes (nothing is downloaded or run from the internet);
 * - the generator: random combinations of the blocks below;
 * - mutations: small changes to recipes that are approved or still testing.
 * Everything is pure and deterministic (seeded), so a pass can be replayed.
 */
import {
  BACKTEST_RULES, atr, backtestStats, donchian, ema, rsi, runBacktest,
  type Bar, type BacktestResult, type BacktestStats, type BacktestTrade, type Series, type Side, type Strategy,
} from "./backtest.js";

// --- More indicators ------------------------------------------------------------

export function sma(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= n) sum -= values[i - n]!;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function bollinger(values: readonly number[], n: number, k: number): { mid: Series; upper: Series; lower: Series } {
  const mid = sma(values, n);
  const upper: Series = new Array(values.length).fill(null);
  const lower: Series = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    const m = mid[i]!;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (values[j]! - m) ** 2;
    const sd = Math.sqrt(v / n);
    upper[i] = m + k * sd;
    lower[i] = m - k * sd;
  }
  return { mid, upper, lower };
}

export function macd(values: readonly number[], fast: number, slow: number, signal: number): { line: Series; signal: Series } {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line: Series = values.map((_, i) => (f[i] != null && s[i] != null ? f[i]! - s[i]! : null));
  const firstIdx = line.findIndex((x) => x != null);
  const sig: Series = new Array(values.length).fill(null);
  if (firstIdx >= 0) {
    const e = ema(line.slice(firstIdx) as number[], signal);
    for (let i = 0; i < e.length; i++) sig[firstIdx + i] = e[i]!;
  }
  return { line, signal: sig };
}

/** Supertrend line and direction (1 up, -1 down). */
export function supertrend(bars: readonly Bar[], n: number, mult: number): { line: Series; dir: Array<1 | -1 | null> } {
  const a = atr(bars, n);
  const line: Series = new Array(bars.length).fill(null);
  const dir: Array<1 | -1 | null> = new Array(bars.length).fill(null);
  let up = 0, dn = 0, d: 1 | -1 = 1;
  for (let i = 0; i < bars.length; i++) {
    const av = a[i];
    if (av == null) continue;
    const b = bars[i]!;
    const mid = (b.h + b.l) / 2;
    const bu = mid - mult * av;
    const bd = mid + mult * av;
    if (dir[i - 1] == null) { up = bu; dn = bd; d = b.c >= mid ? 1 : -1; } else {
      const pc = bars[i - 1]!.c;
      up = pc > up ? Math.max(bu, up) : bu;
      dn = pc < dn ? Math.min(bd, dn) : bd;
      if (d === -1 && b.c > dn) d = 1;
      else if (d === 1 && b.c < up) d = -1;
    }
    dir[i] = d;
    line[i] = d === 1 ? up : dn;
  }
  return { line, dir };
}

/** Wilder's ADX. */
export function adx(bars: readonly Bar[], n: number): Series {
  const out: Series = new Array(bars.length).fill(null);
  let trS = 0, pS = 0, mS = 0, adxV: number | null = null, dxSum = 0, dxCount = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]!, p = bars[i - 1]!;
    const upM = b.h - p.h, dnM = p.l - b.l;
    const pdm = upM > dnM && upM > 0 ? upM : 0;
    const mdm = dnM > upM && dnM > 0 ? dnM : 0;
    const tr = Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c));
    if (i <= n) { trS += tr; pS += pdm; mS += mdm; if (i < n) continue; } else {
      trS = trS - trS / n + tr; pS = pS - pS / n + pdm; mS = mS - mS / n + mdm;
    }
    const pdi = trS > 0 ? (100 * pS) / trS : 0;
    const mdi = trS > 0 ? (100 * mS) / trS : 0;
    const dx = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
    if (adxV === null) {
      dxSum += dx; dxCount++;
      if (dxCount === n) { adxV = dxSum / n; out[i] = adxV; }
    } else { adxV = (adxV * (n - 1) + dx) / n; out[i] = adxV; }
  }
  return out;
}

export function stochastic(bars: readonly Bar[], n: number, smooth: number): { k: Series; d: Series } {
  const raw: Series = new Array(bars.length).fill(null);
  for (let i = n - 1; i < bars.length; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, bars[j]!.h); lo = Math.min(lo, bars[j]!.l); }
    raw[i] = hi > lo ? (100 * (bars[i]!.c - lo)) / (hi - lo) : 50;
  }
  const smoothS = (s: Series): Series => {
    const out: Series = new Array(s.length).fill(null);
    for (let i = 0; i < s.length; i++) {
      let sum = 0, ok = true;
      for (let j = i - smooth + 1; j <= i; j++) { if (j < 0 || s[j] == null) { ok = false; break; } sum += s[j]!; }
      if (ok) out[i] = sum / smooth;
    }
    return out;
  };
  const k = smoothS(raw);
  return { k, d: smoothS(k) };
}

// --- Blocks ---------------------------------------------------------------------

export type Params = Record<string, number>;
type Ctx = { bars: readonly Bar[]; o: Record<string, Series>; intervalMin: number };

interface EntryBlock {
  id: string;
  name: string;
  /** Choices the generator and mutations pick from, per parameter. */
  space: Record<string, readonly number[]>;
  describe(p: Params): string;
  overlays(bars: readonly Bar[], p: Params): Record<string, Series>;
  signal(i: number, c: Ctx, p: Params): Side | null;
}

interface FilterBlock {
  id: string;
  name: string;
  space: Record<string, readonly number[]>;
  describe(p: Params): string;
  overlays(bars: readonly Bar[], p: Params): Record<string, Series>;
  allows(i: number, side: Side, c: Ctx, p: Params): boolean;
}

const closes = (bars: readonly Bar[]) => bars.map((b) => b.c);
const up = (a: Series, b: Series, i: number) => i > 0 && a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null && a[i - 1]! <= b[i - 1]! && a[i]! > b[i]!;
const at = (s: Series | undefined, i: number) => (s ? s[i] ?? null : null);
/** Hidden helper series (not drawn): names start with "_". */
const hidden = (name: string) => `_${name}`;

export const ENTRY_BLOCKS: readonly EntryBlock[] = [
  {
    id: "ema_cross", name: "EMA cross",
    space: { fast: [5, 9, 12, 20], slow: [21, 26, 50, 100] },
    describe: (p) => `EMA ${p.fast} crosses EMA ${p.slow}`,
    overlays: (bars, p) => ({ [`EMA ${p.fast}`]: ema(closes(bars), p.fast!), [`EMA ${p.slow}`]: ema(closes(bars), p.slow!) }),
    signal: (i, c, p) => { const f = c.o[`EMA ${p.fast}`]!, s = c.o[`EMA ${p.slow}`]!; return up(f, s, i) ? "long" : up(s, f, i) ? "short" : null; },
  },
  {
    id: "macd_cross", name: "MACD cross",
    space: { fast: [8, 12], slow: [21, 26], sig: [5, 9] },
    describe: (p) => `MACD ${p.fast}/${p.slow} crosses its ${p.sig}-bar signal line`,
    overlays: (bars, p) => { const m = macd(closes(bars), p.fast!, p.slow!, p.sig!); return { [hidden("macd")]: m.line, [hidden("macdSig")]: m.signal }; },
    signal: (i, c) => { const l = c.o[hidden("macd")]!, s = c.o[hidden("macdSig")]!; return up(l, s, i) ? "long" : up(s, l, i) ? "short" : null; },
  },
  {
    id: "rsi_revert", name: "RSI reversal",
    space: { len: [2, 7, 14], low: [10, 20, 25, 30] },
    describe: (p) => `RSI ${p.len} crosses back above ${p.low} (long) or below ${100 - p.low!} (short)`,
    overlays: (bars, p) => ({ [hidden("rsi")]: rsi(closes(bars), p.len!) }),
    signal: (i, c, p) => {
      const r = at(c.o[hidden("rsi")], i), rp = at(c.o[hidden("rsi")], i - 1);
      if (r == null || rp == null) return null;
      if (rp < p.low! && r >= p.low!) return "long";
      if (rp > 100 - p.low! && r <= 100 - p.low!) return "short";
      return null;
    },
  },
  {
    id: "donchian_break", name: "Range breakout",
    space: { len: [10, 20, 34, 55] },
    describe: (p) => `close breaks the ${p.len}-bar high or low`,
    overlays: (bars, p) => { const d = donchian(bars, p.len!); return { [`${p.len}-bar high`]: d.upper, [`${p.len}-bar low`]: d.lower }; },
    signal: (i, c, p) => {
      const hi = at(c.o[`${p.len}-bar high`], i), lo = at(c.o[`${p.len}-bar low`], i);
      if (hi == null || lo == null) return null;
      const cl = c.bars[i]!.c, pc = c.bars[i - 1]!.c;
      const hp = at(c.o[`${p.len}-bar high`], i - 1), lp = at(c.o[`${p.len}-bar low`], i - 1);
      if (cl > hi && (hp == null || pc <= hp)) return "long";
      if (cl < lo && (lp == null || pc >= lp)) return "short";
      return null;
    },
  },
  {
    id: "bb_revert", name: "Bollinger reversal",
    space: { len: [20, 30], k: [2, 2.5] },
    describe: (p) => `close comes back inside the ${p.len}-bar, ${p.k}-deviation Bollinger band`,
    overlays: (bars, p) => { const b = bollinger(closes(bars), p.len!, p.k!); return { "BB upper": b.upper, "BB lower": b.lower }; },
    signal: (i, c) => {
      const u = c.o["BB upper"]!, l = c.o["BB lower"]!;
      const cl = c.bars[i]!.c, pc = c.bars[i - 1]?.c;
      if (pc == null || u[i] == null || l[i] == null || u[i - 1] == null || l[i - 1] == null) return null;
      if (pc < l[i - 1]! && cl >= l[i]!) return "long";
      if (pc > u[i - 1]! && cl <= u[i]!) return "short";
      return null;
    },
  },
  {
    id: "bb_break", name: "Bollinger breakout",
    space: { len: [20, 30], k: [2, 2.5] },
    describe: (p) => `close breaks out of the ${p.len}-bar, ${p.k}-deviation Bollinger band`,
    overlays: (bars, p) => { const b = bollinger(closes(bars), p.len!, p.k!); return { "BB upper": b.upper, "BB lower": b.lower }; },
    signal: (i, c) => {
      const u = c.o["BB upper"]!, l = c.o["BB lower"]!;
      const cl = c.bars[i]!.c, pc = c.bars[i - 1]?.c;
      if (pc == null || u[i] == null || l[i] == null || u[i - 1] == null || l[i - 1] == null) return null;
      if (pc <= u[i - 1]! && cl > u[i]!) return "long";
      if (pc >= l[i - 1]! && cl < l[i]!) return "short";
      return null;
    },
  },
  {
    id: "supertrend_flip", name: "Supertrend flip",
    space: { len: [7, 10, 14], mult: [2, 3, 4] },
    describe: (p) => `Supertrend ${p.len}/${p.mult} flips direction`,
    overlays: (bars, p) => { const s = supertrend(bars, p.len!, p.mult!); return { Supertrend: s.line, [hidden("stDir")]: s.dir }; },
    signal: (i, c) => {
      const d = c.o[hidden("stDir")]!;
      if (d[i] == null || d[i - 1] == null || d[i] === d[i - 1]) return null;
      return d[i] === 1 ? "long" : "short";
    },
  },
  {
    id: "stoch_cross", name: "Stochastic cross",
    space: { len: [14, 21], smooth: [3], zone: [20, 25] },
    describe: (p) => `Stochastic ${p.len} %K crosses %D under ${p.zone} (long) or over ${100 - p.zone!} (short)`,
    overlays: (bars, p) => { const s = stochastic(bars, p.len!, p.smooth!); return { [hidden("k")]: s.k, [hidden("d")]: s.d }; },
    signal: (i, c, p) => {
      const k = c.o[hidden("k")]!, d = c.o[hidden("d")]!;
      if (up(k, d, i) && k[i]! < p.zone!) return "long";
      if (up(d, k, i) && k[i]! > 100 - p.zone!) return "short";
      return null;
    },
  },
];

/** UTC hours of the main sessions (approximate, no daylight saving). */
export const SESSION_HOURS: Record<string, [number, number]> = { asia: [0, 8], london: [7, 16], ny: [13, 21], london_ny: [7, 21] };
const SESSION_CODES = ["asia", "london", "ny", "london_ny"] as const;

export const FILTER_BLOCKS: readonly FilterBlock[] = [
  {
    id: "trend_ema", name: "Trend filter",
    space: { len: [50, 100, 200] },
    describe: (p) => `only with the trend (price above EMA ${p.len} for longs, below for shorts)`,
    overlays: (bars, p) => ({ [`EMA ${p.len}`]: ema(closes(bars), p.len!) }),
    allows: (i, side, c, p) => { const e = at(c.o[`EMA ${p.len}`], i); return e != null && (side === "long" ? c.bars[i]!.c > e : c.bars[i]!.c < e); },
  },
  {
    id: "adx_min", name: "Trend strength",
    space: { len: [14], min: [20, 25, 30] },
    describe: (p) => `only when ADX ${p.len} is above ${p.min}`,
    overlays: (bars, p) => ({ [hidden("adx")]: adx(bars, p.len!) }),
    allows: (i, _s, c, p) => { const a = at(c.o[hidden("adx")], i); return a != null && a >= p.min!; },
  },
  {
    id: "adx_max", name: "Quiet market",
    space: { len: [14], max: [20, 25] },
    describe: (p) => `only when ADX ${p.len} is below ${p.max} (ranging market)`,
    overlays: (bars, p) => ({ [hidden("adx")]: adx(bars, p.len!) }),
    allows: (i, _s, c, p) => { const a = at(c.o[hidden("adx")], i); return a != null && a < p.max!; },
  },
  {
    id: "session", name: "Session",
    space: { s: [0, 1, 2, 3] },
    describe: (p) => `only during the ${SESSION_CODES[p.s!]?.replace("_", "/")} session (UTC)`,
    overlays: () => ({}),
    allows: (i, _s, c, p) => {
      const [a, b] = SESSION_HOURS[SESSION_CODES[p.s!] ?? "london_ny"]!;
      const h = new Date(c.bars[i]!.t).getUTCHours();
      return h >= a && h < b;
    },
  },
];

const entryBlock = (id: string) => ENTRY_BLOCKS.find((b) => b.id === id);
const filterBlock = (id: string) => FILTER_BLOCKS.find((b) => b.id === id);

// --- Recipes --------------------------------------------------------------------

export interface Recipe {
  entry: { id: string; p: Params };
  filter: { id: string; p: Params } | null;
  /** Stop distance in ATR(14), target in R, time limit in bars. */
  stop: number;
  rr: number;
  maxBars: number;
}

export type RecipeOrigin = "catalog" | "generated" | "mutation" | "builtin";

export interface LibraryEntry {
  key: string;
  name: string;
  recipe: Recipe;
  origin: RecipeOrigin;
  /** Where a catalog strategy comes from, or which recipe a mutation changed. */
  source: string | null;
  parentKey: string | null;
}

const EXIT_SPACE = { stop: [1, 1.5, 2, 2.5, 3], rr: [1, 1.5, 2, 2.5, 3], maxBars: [24, 48, 96, 144] } as const;

const sortedParams = (p: Params) => Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join(",");

/** A stable id for a recipe: the same recipe always gets the same key. */
export function recipeKey(r: Recipe): string {
  const f = r.filter ? `|${r.filter.id}(${sortedParams(r.filter.p)})` : "";
  return `${r.entry.id}(${sortedParams(r.entry.p)})${f}|s${r.stop}|r${r.rr}|b${r.maxBars}`;
}

export function recipeName(r: Recipe): string {
  const e = entryBlock(r.entry.id);
  const f = r.filter ? filterBlock(r.filter.id) : null;
  const ps = Object.values(r.entry.p).join("/");
  return `${e?.name ?? r.entry.id} ${ps}${f ? ` + ${f.name.toLowerCase()}` : ""}`;
}

export function describeRecipe(r: Recipe): string {
  const e = entryBlock(r.entry.id);
  const f = r.filter ? filterBlock(r.filter.id) : null;
  return `Trade when ${e ? e.describe(r.entry.p) : r.entry.id}${f ? `, ${f.describe(r.filter!.p)}` : ""}. Stop ${r.stop} ATR, target ${r.rr}R, close after ${r.maxBars} candles.`;
}

export function validRecipe(r: unknown): r is Recipe {
  if (!r || typeof r !== "object") return false;
  const x = r as Recipe;
  const e = x.entry && entryBlock(x.entry.id);
  if (!e || !x.entry.p || typeof x.entry.p !== "object") return false;
  if (!Object.keys(e.space).every((k) => typeof x.entry.p[k] === "number")) return false;
  if (x.filter) {
    const f = filterBlock(x.filter.id);
    if (!f || !x.filter.p || !Object.keys(f.space).every((k) => typeof x.filter!.p[k] === "number")) return false;
  }
  return [x.stop, x.rr, x.maxBars].every((n) => typeof n === "number" && n > 0 && Number.isFinite(n));
}

/** Turns a recipe into a strategy the engine can replay (fixed parameters, no grid search). */
export function recipeStrategy(r: Recipe, key = recipeKey(r)): Strategy {
  const e = entryBlock(r.entry.id);
  if (!e) throw new Error(`unknown entry block ${r.entry.id}`);
  const f = r.filter ? filterBlock(r.filter.id) : null;
  if (r.filter && !f) throw new Error(`unknown filter block ${r.filter.id}`);
  const intervalMin = 60;
  return {
    id: `lib:${key}`,
    name: recipeName(r),
    describe: () => describeRecipe(r),
    grid: [{}],
    overlays: (bars) => ({ ...e.overlays(bars, r.entry.p), ...(f ? f.overlays(bars, r.filter!.p) : {}) }),
    signal: (i, bars, o) => {
      const side = e.signal(i, { bars, o, intervalMin }, r.entry.p);
      if (!side) return null;
      return !f || f.allows(i, side, { bars, o, intervalMin }, r.filter!.p) ? side : null;
    },
    stopAtr: () => r.stop,
    rr: () => r.rr,
    maxBars: () => r.maxBars,
  };
}

const entry = (key: string, name: string, recipe: Recipe, source: string): LibraryEntry => ({ key, name, recipe, origin: "catalog", source, parentKey: null });

/**
 * Classic strategies from trading literature, written as recipes. Each is
 * a starting point: the agent tests them like any other recipe and rejects
 * the ones that don't work on these markets.
 */
export const CATALOG: readonly LibraryEntry[] = ([
  [{ entry: { id: "donchian_break", p: { len: 20 } }, filter: null, stop: 2, rr: 3, maxBars: 144 }, "Turtle breakout (20-bar)", "Richard Dennis' Turtle Traders: buy a 20-period high, sell a 20-period low"],
  [{ entry: { id: "rsi_revert", p: { len: 2, low: 10 } }, filter: { id: "trend_ema", p: { len: 200 } }, stop: 2, rr: 1, maxBars: 24 }, "Connors RSI-2", "Larry Connors: short-term RSI(2) pullbacks in the direction of the 200 average"],
  [{ entry: { id: "macd_cross", p: { fast: 12, slow: 26, sig: 9 } }, filter: { id: "trend_ema", p: { len: 200 } }, stop: 1.5, rr: 2, maxBars: 96 }, "MACD with 200 EMA", "Gerald Appel's MACD 12/26/9, traded only with the 200 average trend"],
  [{ entry: { id: "bb_revert", p: { len: 20, k: 2 } }, filter: { id: "adx_max", p: { len: 14, max: 25 } }, stop: 1.5, rr: 1.5, maxBars: 48 }, "Bollinger mean reversion", "John Bollinger's bands: fade moves outside the band when the market ranges"],
  [{ entry: { id: "bb_break", p: { len: 20, k: 2 } }, filter: { id: "adx_min", p: { len: 14, min: 20 } }, stop: 2, rr: 2.5, maxBars: 96 }, "Bollinger squeeze breakout", "Bollinger band breakout once the trend starts to strengthen"],
  [{ entry: { id: "supertrend_flip", p: { len: 10, mult: 3 } }, filter: null, stop: 2, rr: 3, maxBars: 144 }, "Supertrend 10/3", "Olivier Seban's Supertrend with the common 10/3 setting"],
  [{ entry: { id: "ema_cross", p: { fast: 9, slow: 21 } }, filter: { id: "adx_min", p: { len: 14, min: 25 } }, stop: 1.5, rr: 2, maxBars: 96 }, "EMA 9/21 with ADX", "Fast moving-average cross, only in a trending market (Wilder's ADX above 25)"],
  [{ entry: { id: "stoch_cross", p: { len: 14, smooth: 3, zone: 20 } }, filter: { id: "trend_ema", p: { len: 100 } }, stop: 1.5, rr: 1.5, maxBars: 48 }, "Stochastic pullback", "George Lane's stochastic: buy oversold crosses in an uptrend"],
  [{ entry: { id: "donchian_break", p: { len: 55 } }, filter: { id: "session", p: { s: 3 } }, stop: 2, rr: 3, maxBars: 144 }, "London/NY breakout", "Session breakout: trade range breaks only while London or New York is open"],
] as Array<[Recipe, string, string]>).map(([r, name, source]) => entry(recipeKey(r), name, r, source));

// --- Generator ------------------------------------------------------------------

/** Small seeded random generator (mulberry32), so passes are reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const pickParams = (rnd: () => number, space: Record<string, readonly number[]>): Params =>
  Object.fromEntries(Object.entries(space).map(([k, v]) => [k, pick(rnd, v)]));

/** Fixes impossible combinations (e.g. a fast average slower than the slow one). */
function tidy(r: Recipe): Recipe {
  const p = { ...r.entry.p };
  if ((r.entry.id === "ema_cross" || r.entry.id === "macd_cross") && p.fast! >= p.slow!) [p.fast, p.slow] = [Math.min(p.fast!, p.slow!), Math.max(p.fast!, p.slow!) + 1];
  return { ...r, entry: { ...r.entry, p } };
}

export function randomRecipe(rnd: () => number): Recipe {
  const e = pick(rnd, ENTRY_BLOCKS);
  const f = rnd() < 0.7 ? pick(rnd, FILTER_BLOCKS) : null;
  return tidy({
    entry: { id: e.id, p: pickParams(rnd, e.space) },
    filter: f ? { id: f.id, p: pickParams(rnd, f.space) } : null,
    stop: pick(rnd, EXIT_SPACE.stop), rr: pick(rnd, EXIT_SPACE.rr), maxBars: pick(rnd, EXIT_SPACE.maxBars),
  });
}

/** Changes one thing about a recipe: one parameter, the filter, or the exit. */
export function mutateRecipe(r: Recipe, rnd: () => number): Recipe {
  const e = entryBlock(r.entry.id)!;
  const choice = Math.floor(rnd() * 4);
  if (choice === 0) {
    const k = pick(rnd, Object.keys(e.space));
    return tidy({ ...r, entry: { ...r.entry, p: { ...r.entry.p, [k]: pick(rnd, e.space[k]!) } } });
  }
  if (choice === 1) {
    if (r.filter && rnd() < 0.3) return { ...r, filter: null };
    const f = pick(rnd, FILTER_BLOCKS);
    return { ...r, filter: { id: f.id, p: pickParams(rnd, f.space) } };
  }
  if (choice === 2) return { ...r, stop: pick(rnd, EXIT_SPACE.stop), rr: pick(rnd, EXIT_SPACE.rr) };
  return { ...r, maxBars: pick(rnd, EXIT_SPACE.maxBars) };
}

/**
 * New recipes for one pass: catalog entries not tried yet come first, then
 * mutations of the best recipes, then random combinations. Never repeats a
 * key the library already has.
 */
export function proposeCandidates(opts: { known: ReadonlySet<string>; parents: readonly LibraryEntry[]; count: number; seed: number }): LibraryEntry[] {
  const rnd = seededRandom(opts.seed);
  const out: LibraryEntry[] = [];
  const seen = new Set(opts.known);
  const add = (e: LibraryEntry) => { if (!seen.has(e.key) && out.length < opts.count) { seen.add(e.key); out.push(e); } };
  for (const c of CATALOG) if (out.length < Math.ceil(opts.count / 2)) add(c);
  let tries = 0;
  while (out.length < opts.count && tries++ < 200) {
    if (opts.parents.length && rnd() < 0.5) {
      const parent = pick(rnd, opts.parents);
      const r = mutateRecipe(parent.recipe, rnd);
      add({ key: recipeKey(r), name: recipeName(r), recipe: r, origin: "mutation", source: `changed from ${parent.name}`, parentKey: parent.key });
    } else {
      const r = randomRecipe(rnd);
      add({ key: recipeKey(r), name: recipeName(r), recipe: r, origin: "generated", source: null, parentKey: null });
    }
  }
  return out;
}

// --- Testing and judging ------------------------------------------------------------

export interface MarketCheck {
  symbol: string;
  intervalMin: number;
  /** Learning part (first 70%) and unseen part (last 30%) with the same, fixed recipe. */
  learn: BacktestStats;
  unseen: BacktestStats;
  /** Whole window, for the chart; trades carry the oos flag. */
  full: BacktestResult;
}

/** One fixed strategy on one market: no parameter picking, so both parts are honest. */
export function checkStrategy(bars: readonly Bar[], strategy: Strategy, symbol: string, intervalMin: number): MarketCheck {
  const split = Math.floor(bars.length * BACKTEST_RULES.inSample);
  const full = runBacktest(bars, strategy, strategy.grid[0] ?? {}, { oosFrom: split, intervalMin });
  return { symbol, intervalMin, ...splitStats(full.trades, full.equity, split, intervalMin), full };
}

/** Learning and unseen stats from one replay, split where the unseen part starts. */
export function splitStats(trades: readonly BacktestTrade[], equity: readonly number[], split: number, intervalMin: number): { learn: BacktestStats; unseen: BacktestStats } {
  const a = trades.filter((t) => !t.oos);
  const b = trades.filter((t) => t.oos);
  const barsIn = (ts: readonly BacktestTrade[]) => ts.reduce((s, t) => s + t.bars, 0);
  return {
    learn: backtestStats(a, equity.slice(0, split), barsIn(a), split, intervalMin),
    unseen: backtestStats(b, equity.slice(Math.max(0, split - 1)), barsIn(b), equity.length - split, intervalMin),
  };
}

export const LIBRARY_RULES = {
  /** Selection markets: enough trades to judge at all. */
  minLearnTrades: 30,
  minUnseenTrades: 20,
  /** Unseen profit factor needed for approval. */
  minUnseenPf: 1.15,
  /** Share of selection markets that must be profitable on the unseen part. */
  minMarketShare: 0.5,
  /** Hold-out markets (never used to pick anything) must agree. */
  minHoldoutTrades: 10,
  /** A candidate that is still undecided after this many passes is rejected. */
  maxPasses: 3,
} as const;

export type LibraryStatus = "testing" | "approved" | "rejected" | "retired";

export interface Aggregate {
  markets: number; profitableMarkets: number;
  learnTrades: number; learnR: number;
  unseenTrades: number; unseenR: number; unseenPf: number | null;
}

export function aggregate(checks: ReadonlyArray<{ full: { trades: readonly BacktestTrade[] } }>): Aggregate {
  const a: Aggregate = { markets: checks.length, profitableMarkets: 0, learnTrades: 0, learnR: 0, unseenTrades: 0, unseenR: 0, unseenPf: null };
  let win = 0, loss = 0;
  for (const c of checks) {
    let marketUnseen = 0;
    for (const t of c.full.trades) {
      if (t.oos) {
        a.unseenTrades++; a.unseenR += t.r; marketUnseen += t.r;
        if (t.r > 0) win += t.r; else loss -= t.r;
      } else { a.learnTrades++; a.learnR += t.r; }
    }
    if (marketUnseen > 0) a.profitableMarkets++;
  }
  a.learnR = Math.round(a.learnR * 100) / 100;
  a.unseenR = Math.round(a.unseenR * 100) / 100;
  a.unseenPf = loss > 0 ? Math.round((win / loss) * 100) / 100 : win > 0 ? null : 0;
  return a;
}

export interface Decision { status: LibraryStatus; reason: string }

const sR = (x: number) => `${x >= 0 ? "+" : ""}${x}R`;

/**
 * The agent's rule for approving and rejecting. Selection markets decide
 * whether a strategy is good enough; hold-out markets, which no choice was
 * made on, must then agree before anything is approved. Approved strategies
 * are re-checked on fresh candles every pass and retired when they stop
 * working.
 */
export function judge(current: LibraryStatus, passes: number, sel: Aggregate, holdout: Aggregate | null): Decision {
  const L = LIBRARY_RULES;
  const enough = sel.learnTrades >= L.minLearnTrades && sel.unseenTrades >= L.minUnseenTrades;
  const good = enough && sel.learnR > 0 && sel.unseenR > 0 && (sel.unseenPf === null || sel.unseenPf >= L.minUnseenPf)
    && sel.profitableMarkets >= Math.ceil(sel.markets * L.minMarketShare);
  const holdoutOk = holdout !== null && holdout.unseenTrades + holdout.learnTrades >= L.minHoldoutTrades && holdout.learnR + holdout.unseenR > 0;
  const summary = `learning ${sR(sel.learnR)} over ${sel.learnTrades}, unseen ${sR(sel.unseenR)} over ${sel.unseenTrades} (profit factor ${sel.unseenPf ?? "n/a"}), profitable on ${sel.profitableMarkets} of ${sel.markets} markets`;
  const hold = holdout ? `; hold-out markets ${sR(Math.round((holdout.learnR + holdout.unseenR) * 100) / 100)} over ${holdout.learnTrades + holdout.unseenTrades} trades` : "";

  if (current === "approved") {
    if (enough && (sel.unseenR <= 0 || sel.learnR <= 0)) return { status: "retired", reason: `Stopped working on fresh candles: ${summary}${hold}.` };
    if (holdout && holdout.learnTrades + holdout.unseenTrades >= L.minHoldoutTrades && holdout.learnR + holdout.unseenR <= 0) return { status: "retired", reason: `Lost money on the hold-out markets: ${summary}${hold}.` };
    return { status: "approved", reason: `Still works: ${summary}${hold}.` };
  }
  if (current !== "testing") return { status: current, reason: "Already decided." };
  if (good && holdoutOk) return { status: "approved", reason: `Made money on data it never saw and on markets nothing was picked on: ${summary}${hold}.` };
  if (good && holdout) return { status: passes + 1 >= L.maxPasses ? "rejected" : "testing", reason: `Good on the selection markets but not confirmed on the hold-out markets: ${summary}${hold}.` };
  if (enough && (sel.unseenR <= 0 || sel.learnR <= 0)) return { status: "rejected", reason: `Not profitable on both parts: ${summary}.` };
  if (enough) return { status: passes + 1 >= L.maxPasses ? "rejected" : "testing", reason: `Profitable but not by enough (needs profit factor ${L.minUnseenPf} and half the markets): ${summary}.` };
  if (passes + 1 >= L.maxPasses) return { status: "rejected", reason: `Too few trades to ever judge after ${passes + 1} passes: ${summary}.` };
  return { status: "testing", reason: `Needs more trades: ${summary}.` };
}
