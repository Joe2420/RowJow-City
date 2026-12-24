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
  /** Why rows were skipped, with counts. */
  skipReasons: Record<string, number>;
  /** Indicator rules sent with bot trades (indicator.rules), by indicator name. Rows of any status count. */
  indicatorRules: Array<{ name: string; rules: Record<string, unknown>; timeframe: string | null }>;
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
  const skipReasons: Record<string, number> = {};
  const rulesByName = new Map<string, { name: string; rules: Record<string, unknown>; timeframe: string | null }>();
  for (const row of rows) {
    const ind = row && typeof row === "object" ? (row as Record<string, unknown>).indicator : null;
    if (ind && typeof ind === "object" && !Array.isArray(ind)) {
      const name = str((ind as Record<string, unknown>).name);
      const rules = (ind as Record<string, unknown>).rules;
      if (name && name.length <= 300 && rules && typeof rules === "object" && !Array.isArray(rules)) {
        rulesByName.set(name, { name, rules: rules as Record<string, unknown>, timeframe: str((row as Record<string, unknown>).timeframe) });
      }
    }
    const r = inspectTrade(row);
    if ("trade" in r) trades.push(r.trade);
    else {
      if (!skipped && row && typeof row === "object") skippedFields = Object.keys(row as object).sort();
      skipped++;
      skipReasons[r.reason] = (skipReasons[r.reason] ?? 0) + 1;
    }
  }
  return { trades, skipped, skippedFields, skipReasons, indicatorRules: [...rulesByName.values()] };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Accepts the field names the journal app is likely to use (snake or camel case). */
export function parseTrade(row: unknown): Trade | null {
  const r = inspectTrade(row);
  return "trade" in r ? r.trade : null;
}

const OPEN_STATUS = new Set(["open", "pending", "active", "running", "cancelled", "canceled", "rejected"]);
const LONG = new Set(["long", "buy", "bull", "bullish", "up", "l"]);
const SHORT = new Set(["short", "sell", "bear", "bearish", "down", "s"]);

/** Like parseTrade, but says why a row was skipped (reasons hold no prices or amounts). */
export function inspectTrade(row: unknown): { trade: Trade } | { reason: string } {
  if (!row || typeof row !== "object") return { reason: "not an object" };
  const o = row as Record<string, unknown>;
  const pick = (...keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== "");
  const status = str(pick("status", "state"))?.toLowerCase();
  if (status && OPEN_STATUS.has(status)) return { reason: `status ${status}` };
  const id = str(pick("id"));
  if (!id) return { reason: "no id" };
  const asset = str(pick("asset", "symbol", "pair"))?.toUpperCase() ?? null;
  if (!asset) return { reason: "no asset" };
  const dirRaw = str(pick("direction", "side"))?.toLowerCase() ?? "";
  const direction = LONG.has(dirRaw) ? "long" : SHORT.has(dirRaw) ? "short" : null;
  if (!direction) return { reason: `direction "${dirRaw.slice(0, 20) || "missing"}"` };
  const closedAt = str(pick("closedAt", "closed_at", "exit_time", "exitTime", "exit_at", "exited_at"));
  if (!closedAt) return { reason: `no exit time (status ${status ?? "missing"})` };
  if (Number.isNaN(Date.parse(closedAt))) return { reason: "unreadable exit time" };
  let pnl = num(pick("pnl", "profit", "PnL", "realized_pnl"));
  const r = num(pick("r", "r_multiple", "rMultiple"));
  const outRaw = str(pick("outcome", "result"))?.toLowerCase();
  if (pnl === null) {
    // Some rows carry only R or only the outcome; that is still enough to learn from.
    if (r !== null) pnl = r;
    else return { reason: `no pnl${outRaw ? ` (outcome ${outRaw.slice(0, 12)})` : ""}` };
  }
  const outcome: Trade["outcome"] = outRaw === "win" || outRaw === "won" || outRaw === "tp" ? "win" : outRaw === "loss" || outRaw === "lost" || outRaw === "sl" ? "loss" : outRaw === "be" || outRaw === "breakeven" || outRaw === "break_even" ? "breakeven" : pnl > 0 ? "win" : pnl < 0 ? "loss" : "breakeven";
  const ind = pick("indicators", "indicator", "indicator_name", "indicatorName", "setup");
  const indicators = (Array.isArray(ind) ? ind : typeof ind === "string" ? ind.split(/[,+]/) : ind && typeof ind === "object" ? [ind] : [])
    .map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? str((x as Record<string, unknown>).name) ?? "" : "").trim())
    .filter(Boolean);
  const src = str(pick("source", "origin"))?.toLowerCase();
  return {
    trade: {
      id, asset, direction,
      openedAt: str(pick("openedAt", "opened_at", "entry_time", "entryTime")) ?? closedAt,
      closedAt, pnl, r, outcome,
      indicators: indicators.length ? indicators : ["(none)"],
      timeframe: str(pick("timeframe", "tf")),
      session: str(pick("session")),
      account: [str(pick("account", "exchange", "account_name")), str(o.account_label)].filter(Boolean).join(" · ") || null,
      source: src === "bot" || o.is_bot === true || o.bot === true ? "bot" : "manual",
    },
  };
}
