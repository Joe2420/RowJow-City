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
  // Feed v2 (25 Dec 2026): rules sit once per indicator in a top-level list, not on each trade.
  const top = body && typeof body === "object" && !Array.isArray(body) ? (body as { indicators?: unknown }).indicators : null;
  const fromList = new Set<string>();
  if (Array.isArray(top)) {
    for (const ind of top) {
      const v = indicatorFromV2(ind);
      if (v) { rulesByName.set(v.name, v); fromList.add(v.name); }
    }
  }
  for (const row of rows) {
    const ind = row && typeof row === "object" ? (row as Record<string, unknown>).indicator : null;
    if (ind && typeof ind === "object" && !Array.isArray(ind)) {
      const name = str((ind as Record<string, unknown>).name);
      const rules = (ind as Record<string, unknown>).rules;
      if (name && name.length <= 300 && !fromList.has(name) && rules && typeof rules === "object" && !Array.isArray(rules)) {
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

// "not placed", "error" and "submitting" rows never became trades (feed v2 relabelled them).
const OPEN_STATUS = new Set(["open", "pending", "active", "running", "cancelled", "canceled", "rejected", "error", "submitting", "not_placed", "not placed"]);
const NO_RESULT_OUTCOME = new Set(["cancelled", "canceled", "not_placed", "not placed", "pending", "open"]);
const LONG = new Set(["long", "buy", "bull", "bullish", "up", "l"]);
const SHORT = new Set(["short", "sell", "bear", "bearish", "down", "s"]);

/** Like parseTrade, but says why a row was skipped (reasons hold no prices or amounts). */
export function inspectTrade(row: unknown): { trade: Trade } | { reason: string } {
  if (!row || typeof row !== "object") return { reason: "not an object" };
  const o = row as Record<string, unknown>;
  const pick = (...keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== "");
  const status = str(pick("status", "state"))?.toLowerCase();
  if (status && OPEN_STATUS.has(status)) return { reason: `status ${status}` };
  const outcomeRaw = str(pick("outcome"))?.toLowerCase();
  if (outcomeRaw && NO_RESULT_OUTCOME.has(outcomeRaw)) return { reason: `outcome ${outcomeRaw}` };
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
    .flatMap((x) => (typeof x === "string" ? [x] : x && typeof x === "object" ? (str((x as Record<string, unknown>).name) ? [str((x as Record<string, unknown>).name)!] : journalNotes(x as Record<string, unknown>)) : []))
    .map((x) => x.trim())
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

/** Manual trades in feed v2 carry journal notes ({ fibonacci: true, ... }) instead of an indicator name. */
function journalNotes(o: Record<string, unknown>): string[] {
  return Object.entries(o)
    .filter(([, v]) => v === true || (typeof v === "string" && v.trim() && !/^(no|none|false|n\/a)$/i.test(v.trim())))
    .map(([k]) => k.replace(/_/g, " "));
}

const condV2 = (c: unknown, required: boolean): Record<string, unknown> | null => {
  if (!c || typeof c !== "object") return null;
  const o = c as Record<string, unknown>;
  const type = str(o.type);
  if (!type) return null;
  return { type, role: o.role ?? null, param: o.lookback ?? o.param ?? null, param2: o.value ?? o.param2 ?? null, session: o.session ?? null, required, note: o.note ?? undefined };
};
const firstNum = (v: unknown): number | null => (Array.isArray(v) ? v.map(num).filter((x): x is number => x !== null).sort((a, b) => a - b)[0] ?? null : num(v));

/**
 * One indicator of feed v2, turned into the rules shape the Town already stores
 * (conditions with param/param2/required, withinBars, ordered, trail, partial, maxBars).
 * The bots' own order life (limit_bars) comes along as orderBars, so a replay lets
 * its limit orders wait as long as the bots' do.
 */
export function indicatorFromV2(x: unknown): { name: string; rules: Record<string, unknown>; timeframe: string | null } | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const name = str(o.name);
  const r = o.rules && typeof o.rules === "object" ? (o.rules as Record<string, unknown>) : null;
  if (!name || name.length > 300 || !r || o.removed === true) return null;
  if (Array.isArray(r.conditions)) return { name, rules: r, timeframe: str(r.timeframe) }; // already the old shape
  const f = o.filters && typeof o.filters === "object" ? (o.filters as Record<string, unknown>) : {};
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const conditions = [
    ...list(r.required_setup_conditions).map((c) => condV2(c, true)),
    ...list(f.required).map((c) => condV2(c, true)),
    ...list(f.optional).map((c) => condV2(c, false)),
  ].filter((c): c is Record<string, unknown> => c !== null);
  const bs = o.bot_settings_in_use && typeof o.bot_settings_in_use === "object" ? (o.bot_settings_in_use as Record<string, unknown>) : {};
  const timeframe = str(r.plan_timeframe);
  const rules: Record<string, unknown> = {
    direction: r.direction ?? "both", timeframe, withinBars: r.within_bars ?? 30, ordered: r.conditions_must_follow_order === true,
    maxBars: r.max_bars_in_trade ?? null, entry: r.entry ?? {}, stop: r.stop ?? {}, target: r.target ?? {},
    trail: r.trailing_stop ?? null, partial: r.partial_take_profit ?? null, conditions,
    summary: str(o.summary) ?? undefined, unsupported: list(o.unsupported).filter((u) => typeof u === "string"),
    ...(firstNum(bs.limit_bars) !== null ? { orderBars: firstNum(bs.limit_bars) } : {}),
    ...(firstNum(bs.max_open) !== null ? { maxOpen: firstNum(bs.max_open) } : {}),
    ...(bs.judge_enabled !== undefined ? { judge: bs.judge_enabled } : {}),
  };
  return { name, rules, timeframe };
}
