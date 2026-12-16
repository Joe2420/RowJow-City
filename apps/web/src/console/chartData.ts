import type { UTCTimestamp } from "lightweight-charts";

/** One candle as the Town API sends it: [open time ms, open, high, low, close]. */
export type Candle = [number, number, number, number, number];

export interface Bar { time: UTCTimestamp; open: number; high: number; low: number; close: number }

/**
 * Lightweight Charts plots in UTC seconds. Shifting each bar by the browser's
 * offset makes the time axis read in the owner's own time zone.
 */
export function toBars(candles: Candle[], offsetMinutes = new Date().getTimezoneOffset()): Bar[] {
  const shift = -offsetMinutes * 60;
  const seen = new Set<number>();
  const bars: Bar[] = [];
  for (const [t, open, high, low, close] of [...candles].sort((a, b) => a[0] - b[0])) {
    const time = Math.floor(t / 1000) + shift;
    if (seen.has(time) || ![open, high, low, close].every(Number.isFinite)) continue;
    seen.add(time);
    bars.push({ time: time as UTCTimestamp, open, high, low, close });
  }
  return bars;
}

/** Index of the first bar at or after the moment the trade opened, or -1. */
export function openedBar(bars: Bar[], openedAt: string, offsetMinutes = new Date().getTimezoneOffset()): number {
  const t = Math.floor(new Date(openedAt).getTime() / 1000) - offsetMinutes * 60;
  return bars.findIndex((b) => b.time >= t);
}

/** Enough decimals to tell the entry, stop and target apart. */
export function priceDecimals(...prices: number[]): number {
  const smallest = Math.min(...prices.filter((p) => p > 0).map(Math.abs));
  if (!Number.isFinite(smallest)) return 2;
  if (smallest >= 1000) return 1;
  if (smallest >= 1) return 3;
  return Math.min(8, Math.ceil(-Math.log10(smallest)) + 4);
}
