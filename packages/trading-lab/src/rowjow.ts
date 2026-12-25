/**
 * joe's own indicators (ROWJOW, BTC Rowjow2 ...) replayed from the rules the
 * journal app sends with each bot trade (indicator.rules in the trades feed).
 *
 * The feed names the conditions and their settings but not the app's code, so
 * this is the Town's reading of them. That is why every replay is first
 * compared with the bots' real entries (matchEntries): a verdict about an
 * indicator only counts when the copy finds most of the trades the bot took.
 *
 * Readings used (long side; shorts are mirrored):
 * - sweep(n): the candle takes the lowest low of the n candles before it and closes back above it.
 * - sfp(n): swing failure: it takes the last confirmed swing low (2 candles each side) of the last n candles and closes back above it.
 * - fvg_tap: price dips into a bullish fair value gap (low of candle k above the high of candle k-2) that formed in the last 50 candles.
 * - bos(n): break of structure: a close above the highest high of the n candles before.
 * - htf_trend(minutes, len): close above the EMA(len) of the higher timeframe's closes.
 * - session(name): candle opens inside the session (UTC hours, see SESSION_HOURS).
 * - rsi_div(min): price makes a lower low than the swing low of the last 30 candles while RSI(14) is at least `min` points higher.
 * - oi_change(n, dir): open interest moved in direction dir (-1 down, 1 up) over n candles (same for both sides).
 * All required conditions must happen inside the last withinBars candles (in the listed order when
 * ordered is true); the setup is armed on the candle that completes it. Entry is a limit order at the
 * fib retracement of the leg from the swing low (lowest low of swingLookback candles) to the high
 * after it, valid for withinBars candles. Stop below the swing low (offsetPct % of price plus bufferAtr
 * ATR). Target rr x risk, or for "liquidity" the swing high when it is at least value x risk away.
 * The fib trail moves the stop to peak - value x (peak - entry) once the trade is triggerR in profit.
 */
import { BACKTEST_RULES, atr, backtestStats, ema, rsi, type Bar, type BacktestResult, type BacktestTrade, type Series, type Side } from "./backtest.js";
import { SESSION_HOURS } from "./library.js";

export interface RuleCondition { type: string; role?: string; param?: number | null; param2?: number | null; session?: string | null; required?: boolean; note?: string }
export interface IndicatorRules {
  direction?: string;
  timeframe?: string | null;
  withinBars?: number;
  /** How many candles the bots' limit order waits before it is cancelled (feed v2 limit_bars). Defaults to withinBars. */
  orderBars?: number | null;
  ordered?: boolean;
  maxBars?: number | null;
  summary?: string;
  entry?: { type?: string; fibRatio?: number; swingLookback?: number };
  stop?: { type?: string; value?: number; bufferAtr?: number; offsetPct?: number };
  target?: { type?: string; value?: number };
  trail?: { type?: string; value?: number; onTarget?: boolean; triggerR?: number };
  partial?: { enabled?: boolean; atR?: number; pct?: number; breakeven?: boolean };
  conditions?: RuleCondition[];
  unsupported?: string[];
}

export const KNOWN_CONDITIONS = new Set(["sweep", "sfp", "fvg_tap", "bos", "htf_trend", "session", "rsi_div", "oi_change"]);

/** True when the object looks like the feed's indicator.rules. */
export function isIndicatorRules(x: unknown): x is IndicatorRules {
  if (!x || typeof x !== "object") return false;
  const r = x as IndicatorRules;
  return Array.isArray(r.conditions) && !!r.entry && typeof r.entry === "object";
}

/** "30m", "30min", "1h", "4h" -> minutes. */
export function timeframeMinutes(tf: string | null | undefined): number | null {
  if (!tf) return null;
  const m = /^(\d{1,3})\s*(m|min|h)$/i.exec(tf.trim());
  if (!m) return null;
  const n = Number(m[1]) * (m[2]!.toLowerCase() === "h" ? 60 : 1);
  return [1, 3, 5, 15, 30, 60, 120, 240].includes(n) ? n : null;
}

export interface RulesReplay extends BacktestResult {
  /** Conditions that were required but could not be tested (left out of the replay). */
  untested: string[];
  /** Conditions treated as met because their data was missing (e.g. no open interest history). */
  assumed: string[];
}

type Flags = { long: boolean[]; short: boolean[] };

function lowest(bars: readonly Bar[], from: number, to: number): number { let x = Infinity; for (let j = Math.max(0, from); j < to; j++) x = Math.min(x, bars[j]!.l); return x; }
function highest(bars: readonly Bar[], from: number, to: number): number { let x = -Infinity; for (let j = Math.max(0, from); j < to; j++) x = Math.max(x, bars[j]!.h); return x; }

function conditionFlags(c: RuleCondition, bars: readonly Bar[], intervalMin: number, oi: Series | null): Flags | "unknown" | "assumed" {
  const n = bars.length;
  const long = new Array<boolean>(n).fill(false);
  const short = new Array<boolean>(n).fill(false);
  const p = c.param ?? 20;
  switch (c.type) {
    case "sweep":
      for (let i = p; i < n; i++) {
        const lo = lowest(bars, i - p, i), hi = highest(bars, i - p, i), b = bars[i]!;
        long[i] = b.l < lo && b.c > lo;
        short[i] = b.h > hi && b.c < hi;
      }
      break;
    case "sfp": {
      // Swing lows/highs confirmed 2 candles later.
      const isLow = (k: number) => k >= 2 && k + 2 < n && [k - 2, k - 1, k + 1, k + 2].every((j) => bars[j]!.l > bars[k]!.l);
      const isHigh = (k: number) => k >= 2 && k + 2 < n && [k - 2, k - 1, k + 1, k + 2].every((j) => bars[j]!.h < bars[k]!.h);
      for (let i = 5; i < n; i++) {
        const b = bars[i]!;
        for (let k = i - 3; k >= Math.max(2, i - p); k--) if (isLow(k)) { long[i] = b.l < bars[k]!.l && b.c > bars[k]!.l; break; }
        for (let k = i - 3; k >= Math.max(2, i - p); k--) if (isHigh(k)) { short[i] = b.h > bars[k]!.h && b.c < bars[k]!.h; break; }
      }
      break;
    }
    case "fvg_tap":
      for (let i = 3; i < n; i++) {
        const b = bars[i]!;
        for (let k = i - 1; k >= Math.max(2, i - 50); k--) {
          const top = bars[k]!.l, bottom = bars[k - 2]!.h; // bullish gap between bottom and top
          if (!long[i] && top > bottom && b.l <= top && b.c >= bottom) long[i] = true;
          const btop = bars[k - 2]!.l, bbot = bars[k]!.h; // bearish gap between bbot and btop
          if (!short[i] && btop > bbot && b.h >= bbot && b.c <= btop) short[i] = true;
          if (long[i] && short[i]) break;
        }
      }
      break;
    case "bos": {
      const m = c.param ?? 10;
      for (let i = m; i < n; i++) {
        long[i] = bars[i]!.c > highest(bars, i - m, i);
        short[i] = bars[i]!.c < lowest(bars, i - m, i);
      }
      break;
    }
    case "htf_trend": {
      const htf = Math.max(intervalMin, c.param ?? 240);
      const len = c.param2 ?? 200;
      const step = htf * 60_000;
      // Closes of completed higher-timeframe candles, and which one is complete at each base candle.
      const htfCloses: number[] = [];
      const htfIdx: number[] = new Array(n).fill(-1);
      let bucket = -1;
      for (let i = 0; i < n; i++) {
        const b = Math.floor(bars[i]!.t / step);
        if (b !== bucket) { if (bucket !== -1) htfCloses.push(bars[i - 1]!.c); bucket = b; }
        htfIdx[i] = htfCloses.length - 1;
      }
      const e = ema(htfCloses, len);
      for (let i = 0; i < n; i++) {
        const v = htfIdx[i]! >= 0 ? e[htfIdx[i]!] : null;
        if (v == null) continue;
        long[i] = bars[i]!.c > v;
        short[i] = bars[i]!.c < v;
      }
      break;
    }
    case "session": {
      const [a, b] = SESSION_HOURS[(c.session ?? "london_ny").toLowerCase()] ?? SESSION_HOURS.london_ny!;
      for (let i = 0; i < n; i++) { const h = new Date(bars[i]!.t).getUTCHours(); long[i] = short[i] = h >= a && h < b; }
      break;
    }
    case "rsi_div": {
      const r = rsi(bars.map((x) => x.c), 14);
      const min = c.param ?? 0;
      for (let i = 31; i < n; i++) {
        const ri = r[i];
        if (ri == null) continue;
        let lo = Infinity, loIdx = -1, hi = -Infinity, hiIdx = -1;
        for (let j = i - 30; j < i - 2; j++) { if (bars[j]!.l < lo) { lo = bars[j]!.l; loIdx = j; } if (bars[j]!.h > hi) { hi = bars[j]!.h; hiIdx = j; } }
        const rl = r[loIdx], rh = r[hiIdx];
        long[i] = bars[i]!.l < lo && rl != null && ri >= rl + min;
        short[i] = bars[i]!.h > hi && rh != null && ri <= rh - min;
      }
      break;
    }
    case "oi_change": {
      if (!oi) return "assumed";
      const m = c.param ?? 20;
      const dir = (c.param2 ?? -1) < 0 ? -1 : 1;
      for (let i = m; i < n; i++) {
        const a = oi[i], b = oi[i - m];
        if (a == null || b == null) continue;
        long[i] = short[i] = dir < 0 ? a < b : a > b;
      }
      break;
    }
    default:
      return "unknown";
  }
  return { long, short };
}

/**
 * Replays one indicator's rules over the candles. `oi` is open interest per
 * candle (same length as bars), or null when there is no history.
 */
export function replayRules(bars: readonly Bar[], rules: IndicatorRules, opts: { name: string; intervalMin: number; oi?: Series | null; oosFrom?: number }): RulesReplay {
  const R = BACKTEST_RULES;
  const n = bars.length;
  const within = Math.max(1, rules.withinBars ?? 30);
  const orderLife = rules.orderBars && rules.orderBars > 0 ? Math.round(rules.orderBars) : within;
  const lookback = Math.max(5, rules.entry?.swingLookback ?? 30);
  const fib = rules.entry?.fibRatio ?? 0.618;
  const atrs = atr(bars, 14);
  const untested: string[] = [];
  const assumed: string[] = [];
  const req: Array<{ c: RuleCondition; f: Flags }> = [];
  for (const c of rules.conditions ?? []) {
    if (c.required === false) continue;
    const f = conditionFlags(c, bars, opts.intervalMin, opts.oi ?? null);
    if (f === "unknown") untested.push(c.type);
    else if (f === "assumed") assumed.push(c.type);
    else req.push({ c, f });
  }
  const sides: Side[] = rules.direction === "long" ? ["long"] : rules.direction === "short" ? ["short"] : ["long", "short"];
  const cost = R.feePct + R.slipPct;
  const trades: BacktestTrade[] = [];
  const equity = new Array<number>(n).fill(R.startEquity);
  const oosFrom = opts.oosFrom ?? Infinity;
  let cash: number = R.startEquity;
  type Order = { side: Side; limit: number; stop: number; target: number; expires: number };
  type Pos = { side: Side; entryBar: number; entry: number; stop: number; stop0: number; target: number; qty: number; left: number; riskUsd: number; fees: number; realized: number; peak: number; mae: number; mfe: number; partialDone: boolean };
  let order: Order | null = null;
  let pos: Pos | null = null;
  let barsInMarket = 0;
  const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

  const lastHit = (f: boolean[], i: number): number => { for (let j = i; j > i - within && j >= 0; j--) if (f[j]) return j; return -1; };

  const finish = (i: number, price: number, reason: BacktestTrade["reason"]) => {
    const p = pos!;
    const sign = p.side === "long" ? 1 : -1;
    const exit = price * (1 - sign * R.slipPct);
    const fees = p.fees + exit * p.left * R.feePct;
    const pnl = p.realized + sign * (exit - p.entry) * p.left - fees;
    cash += pnl;
    trades.push({
      n: trades.length + 1, side: p.side, entryBar: p.entryBar, entryT: bars[p.entryBar]!.t, entry: round(p.entry, 8),
      exitBar: i, exitT: bars[i]!.t, exit: round(exit, 8), stop: round(p.stop0, 8), target: round(p.target, 8),
      qty: round(p.qty, 8), riskUsd: round(p.riskUsd), reason, feesUsd: round(fees), pnlUsd: round(pnl), r: round(pnl / p.riskUsd, 3),
      bars: i - p.entryBar + 1, equityAfter: round(cash), maeR: round(p.mae, 2), mfeR: round(p.mfe, 2), oos: p.entryBar >= oosFrom,
    });
    pos = null;
  };

  for (let i = 1; i < n; i++) {
    const b = bars[i]!;
    // 1. A waiting limit order fills, expires, or is cancelled when price runs to the stop first.
    if (order && !pos) {
      const o = order;
      const long = o.side === "long";
      const touched = long ? b.l <= o.limit : b.h >= o.limit;
      if (touched) {
        const raw = long ? Math.min(b.o, o.limit) : Math.max(b.o, o.limit);
        const entry = raw * (1 + (long ? 1 : -1) * R.slipPct);
        const dist = Math.abs(entry - o.stop);
        const riskUsd = cash * R.riskPct;
        const qty = dist > 0 ? riskUsd / (dist + entry * cost * 2) : 0;
        if (qty > 0 && Number.isFinite(qty) && (long ? o.stop < entry && o.target > entry : o.stop > entry && o.target < entry)) {
          pos = { side: o.side, entryBar: i, entry, stop: o.stop, stop0: o.stop, target: o.target, qty, left: qty, riskUsd, fees: entry * qty * R.feePct, realized: 0, peak: entry, mae: 0, mfe: 0, partialDone: false };
        }
        order = null;
      } else if (i > o.expires || (long ? b.l <= o.stop : b.h >= o.stop)) order = null;
    }
    // 2. Manage the open position (stop first, then partial, target and trail).
    if (pos) {
      barsInMarket++;
      const p: Pos = pos;
      const long = p.side === "long";
      const sign = long ? 1 : -1;
      const risk = Math.abs(p.entry - p.stop0);
      p.mae = Math.min(p.mae, (long ? b.l - p.entry : p.entry - b.h) / risk);
      p.mfe = Math.max(p.mfe, (long ? b.h - p.entry : p.entry - b.l) / risk);
      if (long ? b.l <= p.stop : b.h >= p.stop) finish(i, long ? Math.min(b.o, p.stop) : Math.max(b.o, p.stop), "stop");
      else {
        const pr = rules.partial;
        if (pr?.enabled && !p.partialDone && p.mfe >= (pr.atR ?? 1)) {
          const px = p.entry + sign * (pr.atR ?? 1) * risk;
          const q = p.left * Math.min(1, Math.max(0, (pr.pct ?? 50) / 100));
          p.realized += sign * (px - p.entry) * q;
          p.fees += px * q * R.feePct;
          p.left -= q;
          p.partialDone = true;
          if (pr.breakeven) p.stop = long ? Math.max(p.stop, p.entry) : Math.min(p.stop, p.entry);
        }
        if (long ? b.h >= p.target : b.l <= p.target) finish(i, p.target, "target");
        else if (rules.maxBars && i - p.entryBar + 1 >= rules.maxBars) finish(i, b.c, "time");
        else {
          p.peak = long ? Math.max(p.peak, b.h) : Math.min(p.peak, b.l);
          const tr = rules.trail;
          if (tr && tr.type && tr.type !== "none" && p.mfe >= (tr.triggerR ?? 1)) {
            const keep = p.peak - sign * (tr.value ?? 0.618) * Math.abs(p.peak - p.entry);
            p.stop = long ? Math.max(p.stop, keep) : Math.min(p.stop, keep);
          }
        }
      }
    }
    // 3. When flat with no order, look for a setup completed on this candle's close.
    if (!pos && !order && i < n - 1 && req.length) {
      for (const side of sides) {
        const hits = req.map((r) => lastHit(side === "long" ? r.f.long : r.f.short, i));
        if (hits.some((h) => h < 0) || Math.max(...hits) !== i) continue;
        if (rules.ordered && hits.some((h, k) => k > 0 && h < hits[k - 1]!)) continue;
        const a = atrs[i];
        if (!a) continue;
        const long = side === "long";
        // Leg from the swing extreme to the best price after it.
        let extIdx = i;
        for (let j = i; j > i - lookback && j >= 0; j--) if (long ? bars[j]!.l < bars[extIdx]!.l : bars[j]!.h > bars[extIdx]!.h) extIdx = j;
        const ext = long ? bars[extIdx]!.l : bars[extIdx]!.h;
        let far = long ? -Infinity : Infinity;
        for (let j = extIdx; j <= i; j++) far = long ? Math.max(far, bars[j]!.h) : Math.min(far, bars[j]!.l);
        const leg = Math.abs(far - ext);
        if (!(leg > 0)) continue;
        const limit = long ? far - fib * leg : far + fib * leg;
        const off = ext * ((rules.stop?.offsetPct ?? 0) / 100) + (rules.stop?.bufferAtr ?? 0) * a;
        const stop = long ? ext - off : ext + off;
        const risk = Math.abs(limit - stop);
        if (!(risk > 0)) continue;
        const tv = rules.target?.value ?? 2;
        let target = long ? limit + tv * risk : limit - tv * risk;
        if (rules.target?.type === "liquidity" && Math.abs(far - limit) >= tv * risk) target = far;
        order = { side, limit, stop, target, expires: i + orderLife };
        break;
      }
    }
    // 4. Mark to market.
    if (pos) {
      const p: Pos = pos;
      const sign = p.side === "long" ? 1 : -1;
      equity[i] = round(cash + p.realized + sign * (b.c - p.entry) * p.left - p.fees);
    } else equity[i] = round(cash);
  }
  if (pos) finish(n - 1, bars[n - 1]!.c, "end");
  equity[n - 1] = round(cash);

  const overlays: Record<string, Series> = {};
  const htf = (rules.conditions ?? []).find((c) => c.type === "htf_trend" && c.required !== false);
  if (htf) overlays[`HTF EMA ${htf.param2 ?? 200} (${htf.param ?? 240}m)`] = htfLine(bars, opts.intervalMin, htf.param ?? 240, htf.param2 ?? 200);
  const summary = rules.summary?.trim() || describeRules(rules);
  return {
    strategy: `joe:${opts.name}`, params: {}, description: summary.slice(0, 600), trades, equity, overlays,
    stats: backtestStats(trades, equity, barsInMarket, n - 1, opts.intervalMin),
    untested, assumed,
  };
}

function htfLine(bars: readonly Bar[], intervalMin: number, minutes: number, len: number): Series {
  const step = Math.max(intervalMin, minutes) * 60_000;
  const closes: number[] = [];
  const idx: number[] = [];
  let bucket = -1;
  for (let i = 0; i < bars.length; i++) {
    const b = Math.floor(bars[i]!.t / step);
    if (b !== bucket) { if (bucket !== -1) closes.push(bars[i - 1]!.c); bucket = b; }
    idx.push(closes.length - 1);
  }
  const e = ema(closes, len);
  return idx.map((k) => (k >= 0 ? e[k] ?? null : null));
}

/** A one-line description when the feed has no summary. */
export function describeRules(r: IndicatorRules): string {
  const conds = (r.conditions ?? []).filter((c) => c.required !== false).map((c) => `${c.type}${c.param != null ? `(${c.param}${c.param2 != null ? `,${c.param2}` : ""})` : ""}`).join(" + ");
  return `Needs ${conds || "no conditions"} within ${r.withinBars ?? 30} candles, then a ${r.entry?.fibRatio ?? 0.618} fib limit entry; target ${r.target?.type ?? "rr"} ${r.target?.value ?? 2}.`;
}

export interface EntryMatch {
  /** Real bot entries inside the replayed window. */
  real: number;
  /** Real entries the copy also took (same side, within the tolerance). */
  matched: number;
  /** Trades the copy took. */
  copyTrades: number;
  /** matched / real, or null without real entries. */
  rate: number | null;
  /**
   * Copy trades between the first and last real entry (plus the tolerance), so
   * a copy that trades far more often than the bot shows up even when it finds
   * most real entries. The bots usually ran for a few days while the copy
   * covers months, so only this span is fair to compare.
   */
  copyInSpan: number;
  /** The copy's result (R) over those same days, to set beside what the bots made then. */
  copyInSpanR: number;
  /** The bots' own result (R) on their real entries inside the candles, when the entries carry r. */
  realR: number;
}

/** How many of the bot's real entries the copy reproduces (same side, within `tolBars` candles). */
export function matchEntries(real: ReadonlyArray<{ t: number; side: Side; r?: number | null }>, trades: readonly BacktestTrade[], bars: readonly Bar[], intervalMin: number, tolBars = 6): EntryMatch {
  if (!bars.length) return { real: 0, matched: 0, copyTrades: trades.length, rate: null, copyInSpan: 0, copyInSpanR: 0, realR: 0 };
  const from = bars[0]!.t, to = bars.at(-1)!.t + intervalMin * 60_000;
  const inside = real.filter((e) => e.t >= from && e.t < to);
  const tol = tolBars * intervalMin * 60_000;
  const matched = inside.filter((e) => trades.some((t) => t.side === e.side && Math.abs(t.entryT - e.t) <= tol)).length;
  const first = Math.min(...inside.map((e) => e.t)) - tol, last = Math.max(...inside.map((e) => e.t)) + tol;
  const span = inside.length ? trades.filter((t) => t.entryT >= first && t.entryT <= last) : [];
  const copyInSpan = span.length;
  const copyInSpanR = Math.round(span.reduce((a, t) => a + (t.r ?? 0), 0) * 100) / 100;
  return { real: inside.length, matched, copyTrades: trades.length, rate: inside.length ? Math.round((matched / inside.length) * 100) / 100 : null, copyInSpan, copyInSpanR, realR: Math.round(inside.reduce((a, e) => a + (e.r ?? 0), 0) * 100) / 100 };
}
