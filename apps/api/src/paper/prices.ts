import type { Candle } from "./engine.js";

/**
 * Public market data for the paper desk. Read only: Bybit's public market
 * endpoints need no account and no key, and the Town never calls any
 * endpoint that could place, change or cancel an order.
 */
export interface PriceSource {
  readonly enabled: boolean;
  /** Candles in time order (oldest first). interval in minutes. */
  candles(symbol: string, intervalMin: number, opts: { start?: number; limit: number }): Promise<Candle[]>;
  /** Open interest history (oldest first), where the source has it. */
  openInterest?(symbol: string, intervalMin: number, opts: { start: number; end: number }): Promise<Array<{ t: number; oi: number }>>;
}

/** Bybit's open-interest intervals, in minutes. */
const OI_INTERVALS: Record<number, string> = { 5: "5min", 15: "15min", 30: "30min", 60: "1h", 240: "4h" };

export class PriceError extends Error {
  constructor(public readonly code: "prices_unavailable" | "unknown_symbol", message: string) {
    super(message);
  }
}

const INTERVALS = new Set([1, 3, 5, 15, 30, 60, 120, 240, 360, 720]);

export class BybitPrices implements PriceSource {
  readonly enabled = true;
  constructor(private readonly baseUrl: string, private readonly fetchImpl: typeof fetch = fetch) {}

  async candles(symbol: string, intervalMin: number, opts: { start?: number; limit: number }): Promise<Candle[]> {
    if (!INTERVALS.has(intervalMin)) throw new Error(`unsupported interval ${intervalMin}`);
    if (!/^[A-Z0-9]{2,30}$/.test(symbol)) throw new PriceError("unknown_symbol", `Not a market symbol: ${symbol}`);
    // Only the public kline endpoint; the path is fixed here, never built from agent input.
    const url = new URL("/v5/market/kline", this.baseUrl);
    url.searchParams.set("category", "linear");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("interval", String(intervalMin));
    url.searchParams.set("limit", String(Math.max(1, Math.min(1000, opts.limit))));
    if (opts.start !== undefined) url.searchParams.set("start", String(Math.floor(opts.start)));
    let data: { retCode?: number; retMsg?: string; result?: { list?: string[][] } };
    try {
      const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = (await res.json()) as typeof data;
    } catch (e) {
      throw new PriceError("prices_unavailable", `Market data is not reachable: ${(e as Error).message}`);
    }
    if (data.retCode !== 0) {
      if (/symbol/i.test(data.retMsg ?? "")) throw new PriceError("unknown_symbol", `${symbol} is not listed: ${data.retMsg}`);
      throw new PriceError("prices_unavailable", `Market data error: ${data.retMsg ?? "unknown"}`);
    }
    // Bybit lists newest first: [start, open, high, low, close, volume, turnover].
    return (data.result?.list ?? [])
      .map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]) }))
      .filter((k) => [k.t, k.o, k.h, k.l, k.c].every(Number.isFinite))
      .sort((a, b) => a.t - b.t);
  }

  /** Public /v5/market/open-interest, 200 points a page, walked forward in windows. */
  async openInterest(symbol: string, intervalMin: number, opts: { start: number; end: number }): Promise<Array<{ t: number; oi: number }>> {
    const code = OI_INTERVALS[intervalMin];
    if (!code) return [];
    if (!/^[A-Z0-9]{2,30}$/.test(symbol)) throw new PriceError("unknown_symbol", `Not a market symbol: ${symbol}`);
    const step = intervalMin * 60_000;
    const out = new Map<number, number>();
    for (let s = opts.start; s <= opts.end; s += 200 * step) {
      const url = new URL("/v5/market/open-interest", this.baseUrl);
      url.searchParams.set("category", "linear");
      url.searchParams.set("symbol", symbol);
      url.searchParams.set("intervalTime", code);
      url.searchParams.set("startTime", String(Math.floor(s)));
      url.searchParams.set("endTime", String(Math.floor(Math.min(opts.end, s + 200 * step - 1))));
      url.searchParams.set("limit", "200");
      let data: { retCode?: number; retMsg?: string; result?: { list?: Array<{ openInterest?: string; timestamp?: string }> } };
      try {
        const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = (await res.json()) as typeof data;
      } catch (e) {
        throw new PriceError("prices_unavailable", `Open interest is not reachable: ${(e as Error).message}`);
      }
      if (data.retCode !== 0) throw new PriceError("prices_unavailable", `Open interest error: ${data.retMsg ?? "unknown"}`);
      for (const r of data.result?.list ?? []) {
        const t = Number(r.timestamp), oi = Number(r.openInterest);
        if (Number.isFinite(t) && Number.isFinite(oi)) out.set(t, oi);
      }
    }
    return [...out.entries()].map(([t, oi]) => ({ t, oi })).sort((a, b) => a.t - b.t);
  }
}

export const disabledPrices: PriceSource = {
  enabled: false,
  candles: async () => {
    throw new PriceError("prices_unavailable", "The paper desk is switched off (PAPER=off).");
  },
};
