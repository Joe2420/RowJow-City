import type { Trade } from "./types.js";

/**
 * Reads joe's read-only trades feed (an edge function in the journal app).
 * The token comes from the Town's .env and is sent as a header, never in the URL.
 * Bad rows are skipped and counted, so one odd trade never stops the Lab.
 */
export interface FeedConfig {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface FeedResult {
  trades: Trade[];
  skipped: number;
  /** Field names (never values) of the first skipped row, to help fix the feed. */
  skippedFields: string[];
}

export async function readTradesFeed(cfg: FeedConfig, since: string | null): Promise<FeedResult> {
  const url = new URL(cfg.url);
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("trades feed must use https");
  if (since) url.searchParams.set("since", since);
  const f = cfg.fetchImpl ?? fetch;
  const res = await f(url, { method: "GET", headers: { "x-feed-token": cfg.token, accept: "application/json" }, signal: AbortSignal.timeout(cfg.timeoutMs ?? 20_000) });
  if (!res.ok) throw new Error(`trades feed answered ${res.status}`);
  const body: unknown = await res.json();
  const rows = Array.isArray(body) ? body : body && typeof body === "object" && Array.isArray((body as { trades?: unknown }).trades) ? (body as { trades: unknown[] }).trades : null;
  if (!rows) throw new Error("trades feed did not return a list of trades");
  const trades: Trade[] = [];
  let skipped = 0;
  let skippedFields: string[] = [];
  for (const row of rows) {
    const t = parseTrade(row);
    if (t) trades.push(t);
    else {
      if (!skipped && row && typeof row === "object") skippedFields = Object.keys(row as object).sort();
      skipped++;
    }
  }
  return { trades, skipped, skippedFields };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Accepts the field names the journal app is likely to use (snake or camel case). */
export function parseTrade(row: unknown): Trade | null {
  if (!row || typeof row !== "object") return null;
  const o = row as Record<string, unknown>;
  const pick = (...keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null);
  const id = str(pick("id"));
  const asset = str(pick("asset", "symbol", "pair"))?.toUpperCase() ?? null;
  const dirRaw = str(pick("direction", "side"))?.toLowerCase();
  const direction = dirRaw === "long" || dirRaw === "buy" ? "long" : dirRaw === "short" || dirRaw === "sell" ? "short" : null;
  const closedAt = str(pick("closedAt", "closed_at", "exit_time", "exitTime", "exit_at", "exited_at"));
  const pnl = num(pick("pnl", "profit", "PnL"));
  if (!id || !asset || !direction || !closedAt || pnl === null || Number.isNaN(Date.parse(closedAt))) return null;
  const r = num(pick("r", "r_multiple", "rMultiple"));
  const outRaw = str(pick("outcome", "result"))?.toLowerCase();
  const outcome = outRaw === "win" || outRaw === "loss" ? outRaw : outRaw === "be" || outRaw === "breakeven" ? "breakeven" : pnl > 0 ? "win" : pnl < 0 ? "loss" : "breakeven";
  const ind = pick("indicators", "indicator", "indicator_name", "indicatorName", "setup");
  const indicators = (Array.isArray(ind) ? ind : typeof ind === "string" ? ind.split(/[,+]/) : ind && typeof ind === "object" ? [ind] : [])
    .map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? str((x as Record<string, unknown>).name) ?? "" : "").trim())
    .filter(Boolean);
  const src = str(pick("source", "origin"))?.toLowerCase();
  return {
    id, asset, direction,
    openedAt: str(pick("openedAt", "opened_at", "entry_time", "entryTime")) ?? closedAt,
    closedAt, pnl, r, outcome,
    indicators: indicators.length ? indicators : ["(none)"],
    timeframe: str(pick("timeframe", "tf")),
    session: str(pick("session")),
    account: str(pick("account", "exchange", "account_name")),
    source: src === "bot" || o.is_bot === true || o.bot === true ? "bot" : "manual",
  };
}
