import type { Trade } from "@rowjow/trading-lab";
import type { CrewMember } from "./backtest.js";
import type { Queryable } from "./db.js";
import { closedPositions, openPositions } from "./paper/desk.js";

/**
 * The Trading village's live desk (joe, 30 Dec 2026): one screen with what each
 * agent is doing next to the trade log, like a trading floor. Read only. It
 * gathers what is already recorded: the audit log, the Lab's playbooks, the
 * backtest agent's passes, the paper desk and the bots' real trades.
 */

export type DeskStatus = "working" | "watching" | "waiting" | "idle" | "off";
export interface DeskAgent {
  key: string; name: string; house: string; kind: "code" | "agent";
  status: DeskStatus;
  /** One line: what it is doing right now. */
  doing: string;
  last: { at: string; text: string } | null;
  /** When it runs next, as an ISO time, or null when it runs on demand. */
  next: string | null;
}
export interface DeskEvent { at: string; agent: string; text: string; tone: "good" | "bad" | "info" }
export interface DeskTrade {
  at: string; source: "paper" | "bot"; asset: string; side: "long" | "short"; open: boolean;
  /** R result when closed (null while open, or when the trade has none). */
  r: number | null;
  by: string; detail: string;
}
export interface TradingDesk { agents: DeskAgent[]; activity: DeskEvent[]; trades: DeskTrade[]; generatedAt: string }

const ACTIONS = ["trading_lab.playbook_published", "trading_lab.playbook_push", "backtest.batch_completed", "backtest.library_pass", "backtest.critic_review", "paper.open", "paper.close"];
const signed = (x: number, d = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}`;
/** ISO time, or "" when the stored time can't be read (such rows are left out). */
const iso = (d: Date | string | null | undefined) => { const t = d ? new Date(d).getTime() : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : ""; };
const arr = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

/** One audit row as a line on the activity feed. */
export function describeEvent(action: string, outcome: string, a: Record<string, unknown>, agentName: string | null): { agent: string; text: string; tone: DeskEvent["tone"] } | null {
  const n = (k: string) => (typeof a[k] === "number" ? (a[k] as number) : 0);
  switch (action) {
    case "trading_lab.playbook_published": {
      const changes = arr(a.changes);
      return { agent: "Trading Lab", tone: "info", text: `Read ${n("newTrades")} new trade${n("newTrades") === 1 ? "" : "s"} and rebuilt the playbook: keep ${n("keep")}, testing ${n("testing")}, dump ${n("dump")}${changes.length ? `. ${changes.length} change${changes.length === 1 ? "" : "s"}, e.g. ${changes[0]}` : ""}` };
    }
    case "trading_lab.playbook_push":
      return { agent: "Trading Lab", tone: outcome === "succeeded" ? "good" : "bad", text: outcome === "succeeded" ? "Sent the new playbook to your bot app" : "Could not send the playbook to your bot app" };
    case "backtest.batch_completed": {
      const best = a.best && typeof a.best === "object" ? (a.best as { strategy?: string; verdict?: string; outOfSampleR?: number }) : null;
      return { agent: "Backtest agent", tone: best?.verdict === "promising" ? "good" : "info", text: `Tested ${a.symbol} ${a.intervalMin}m on ${n("bars")} candles${best ? `: best ${best.strategy} ${signed(best.outOfSampleR ?? 0)}R unseen (${String(best.verdict ?? "").replace(/_/g, " ")})` : ""}` };
    }
    case "backtest.library_pass": {
      const changes = arr(a.changes), failed = arr(a.failed);
      const approved = changes.filter((c) => /-> approved$/.test(c)).length;
      const who = a.agent === "indicators" ? "Indicator tester" : a.agent === "strategies" ? "Strategy hunter" : "Backtest agent";
      const what = a.agent === "indicators" ? `${n("tested")} of your indicators` : `${n("tested")} strategies`;
      return { agent: who, tone: approved ? "good" : failed.length ? "bad" : "info", text: `Checked ${what} on ${arr(a.markets).length} markets: ${changes.length} changed status${approved ? `, ${approved} approved` : ""}${failed.length ? `, ${failed.length} market${failed.length === 1 ? "" : "s"} failed` : ""}` };
    }
    case "backtest.critic_review": {
      const tests = arr(a.tests), failed = tests.filter((t) => /: failed$/.test(t)).map((t) => t.replace(/: failed$/, "").toLowerCase());
      const name = String(a.name ?? "a strategy");
      if (a.verdict === "broken") return { agent: "Critic", tone: "bad", text: `Broke ${name}: it failed ${failed.join(" and ")}, so it is ${String(a.after ?? "rejected")}` };
      if (a.verdict === "warning") return { agent: "Critic", tone: "info", text: `Could not quite break ${name}, one warning: ${failed[0] ?? "a test"} failed` };
      return { agent: "Critic", tone: "good", text: `Tried to break ${name} and could not: it stays approved` };
    }
    case "paper.open": {
      const who = agentName ?? "Paper Trader";
      if (outcome !== "succeeded") return { agent: who, tone: "bad", text: `Idea on ${a.asset} ${a.direction} refused: ${arr(a.problems)[0] ?? "against the playbook"}` };
      return { agent: who, tone: "info", text: `Opened a paper ${a.direction} on ${a.asset} at ${a.entry} (stop ${a.stop}, target ${a.target})` };
    }
    case "paper.close": {
      const r = typeof a.r === "number" ? a.r : null;
      return { agent: "Paper desk", tone: r === null ? "info" : r > 0 ? "good" : "bad", text: `Closed the paper ${a.direction} on ${a.asset}: ${String(a.reason ?? "closed")}${r !== null ? `, ${signed(r)}R` : ""}` };
    }
    default: return null;
  }
}

export async function tradingDesk(db: Queryable, opts: { backtestBusy: boolean; crew?: CrewMember[]; backtestEveryHours: number; pricesOn: boolean; now?: number; labEveryMinutes?: number; feedOn?: boolean }): Promise<TradingDesk> {
  const now = opts.now ?? Date.now();
  const labEvery = opts.labEveryMinutes ?? Number(process.env.LAB_EVERY_MINUTES ?? "60");
  const feedOn = opts.feedOn ?? !!(process.env.TRADES_FEED_URL && process.env.TRADES_FEED_TOKEN);

  const events = (await db.query<{ occurred_at: Date; actor_id: string | null; action: string; outcome: string; args_summary: Record<string, unknown>; name: string | null }>(
    `SELECT e.occurred_at, e.actor_id, e.action, e.outcome, e.args_summary, a.display_name AS name
       FROM audit_events e LEFT JOIN agents a ON e.actor_type = 'agent' AND a.id::text = e.actor_id
      WHERE e.action = ANY($1) ORDER BY e.seq_no DESC LIMIT 60`, [ACTIONS])).rows;
  const activity: DeskEvent[] = events.flatMap((e) => {
    const d = describeEvent(e.action, e.outcome, e.args_summary ?? {}, e.name);
    return d && iso(e.occurred_at) ? [{ at: iso(e.occurred_at), ...d }] : [];
  });
  const lastOf = (agent: string) => activity.find((x) => x.agent === agent) ?? null;

  // The code agents: they run on timers, so "next" is when the timer comes round.
  const pb = (await db.query<{ created_at: Date }>("SELECT created_at FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1")).rows[0];
  const labLast = lastOf("Trading Lab");
  const lab: DeskAgent = {
    key: "lab", name: "Trading Lab", house: "Trading Lab", kind: "code",
    status: feedOn && labEvery > 0 ? "waiting" : "off",
    doing: feedOn && labEvery > 0 ? `Reads your bots' trades every ${labEvery} min and keeps the playbook up to date` : "Off: the trades feed is not set",
    last: labLast ? { at: labLast.at, text: labLast.text } : pb ? { at: iso(pb.created_at), text: "Rebuilt the playbook" } : null,
    next: null,
  };
  const btLast = (await db.query<{ at: Date | null }>("SELECT max(created_at) AS at FROM backtest_batches WHERE source = 'agent'")).rows[0]?.at ?? null;
  const btOn = opts.pricesOn && opts.backtestEveryHours > 0;
  const btNext = btOn ? new Date(Math.max(now, (btLast ? new Date(btLast).getTime() : now) + opts.backtestEveryHours * 3_600_000)) : null;
  // Three backtest agents (DECISIONS/0046): one desk each, live while a pass runs.
  const crew = opts.crew ?? [];
  const oldLast = lastOf("Backtest agent");
  const backtesters: DeskAgent[] = (crew.length ? crew : [{ agent: "strategies", name: "Strategy hunter", state: "idle", doing: "", since: "" }, { agent: "indicators", name: "Indicator tester", state: "idle", doing: "", since: "" }, { agent: "critic", name: "Critic", state: "idle", doing: "", since: "" }] as CrewMember[]).map((m) => {
    const ev = lastOf(m.name) ?? (m.agent === "critic" ? null : oldLast);
    const live = opts.backtestBusy && m.state !== "idle";
    const job = m.agent === "critic" ? "Tries to break everything the other two approve" : m.agent === "indicators" ? "Replays your ROWJOW indicators on the coins your bots trade" : "Finds new strategies, tests them and re-checks the approved ones";
    return {
      key: `backtest-${m.agent}`, name: m.name, house: "Backtesting", kind: "code",
      status: live ? (m.state === "working" ? "working" : "watching") : btOn ? "waiting" : "off",
      doing: live ? m.doing : !btOn ? "Off: market data is switched off" : `${job}, every ${opts.backtestEveryHours} h${m.doing.startsWith("Done") ? `. Last time: ${m.doing.replace(/^Done: /, "")}` : ""}`,
      last: ev ? { at: ev.at, text: ev.text } : btLast && m.agent !== "critic" ? { at: iso(btLast), text: "Finished a pass" } : null,
      next: !opts.backtestBusy && btNext ? btNext.toISOString() : null,
    };
  });
  const open = await openPositions(db);
  const closed = await closedPositions(db, 30);
  const deskLast = lastOf("Paper desk");
  const desk: DeskAgent = {
    key: "desk", name: "Paper desk", house: "Trade Journal", kind: "code",
    status: !opts.pricesOn ? "off" : open.length ? "watching" : "idle",
    doing: !opts.pricesOn ? "Off: market data is switched off" : open.length ? `Watching ${open.length} open paper trade${open.length === 1 ? "" : "s"}: ${open.slice(0, 3).map((p) => `${p.asset} ${p.direction}`).join(", ")}` : "No open paper trades; checks prices every minute when there are",
    last: deskLast ? { at: deskLast.at, text: deskLast.text } : null,
    next: null,
  };

  // Hired agents in the village (Trading OS and its houses), with the task they are on.
  const hired = (await db.query<{ id: string; name: string; house: string; status: string; title: string | null; task_status: string | null; note: string | null; updated: Date | null }>(
    `WITH village AS (SELECT id, name FROM departments WHERE name = 'Trading OS' OR parent_id = (SELECT id FROM departments WHERE name = 'Trading OS'))
     SELECT a.id, a.display_name AS name, v.name AS house, a.status, t.title, t.status AS task_status, t.status_note AS note, t.updated_at AS updated
       FROM agents a JOIN village v ON v.id = a.department_id
       LEFT JOIN LATERAL (
         SELECT title, status, status_note, updated_at FROM tasks
          WHERE (lead_agent_id = a.id OR a.id = ANY(assignees)) AND status IN ('assigned','in_progress','blocked','review')
          ORDER BY updated_at DESC LIMIT 1) t ON true
      WHERE a.status IN ('active','paused')
      ORDER BY a.role, a.display_name`)).rows;
  const agents: DeskAgent[] = [lab, ...backtesters, desk, ...hired.map((h): DeskAgent => {
    const ev = activity.find((x) => x.agent === h.name);
    return {
      key: h.id, name: h.name, house: h.house, kind: "agent",
      status: h.status === "paused" ? "off" : h.task_status === "in_progress" ? "working" : h.task_status ? "waiting" : "idle",
      doing: h.status === "paused" ? "Paused" : h.title ? `${h.task_status === "in_progress" ? "Working on" : h.task_status === "review" ? "Waiting for review of" : h.task_status === "blocked" ? "Blocked on" : "Next up"}: ${h.title}${h.note ? `. ${h.note}` : ""}` : "No task right now",
      last: ev ? { at: ev.at, text: ev.text } : h.updated ? { at: iso(h.updated), text: "Updated its task" } : null,
      next: null,
    };
  })];

  // One trade log: the paper desk's simulated trades and your bots' real ones, newest first.
  const bot = (await db.query<{ trade: Partial<Trade>; closed_at: Date }>("SELECT trade, closed_at FROM trading_lab_trades WHERE trade ? 'asset' ORDER BY closed_at DESC LIMIT 40")).rows
    .map((r) => ({ ...r.trade, closedAt: r.trade.closedAt ?? iso(r.closed_at) }))
    .filter((t): t is Trade => typeof t.asset === "string" && (t.direction === "long" || t.direction === "short"));
  const trades: DeskTrade[] = [
    ...open.map((p): DeskTrade => ({ at: iso(p.opened_at), source: "paper", asset: p.asset, side: p.direction, open: true, r: null, by: "Paper desk", detail: `entry ${p.entry}, stop ${p.stop}, target ${p.target}` })),
    ...closed.map((p): DeskTrade => ({ at: iso(p.closed_at ?? p.opened_at), source: "paper", asset: p.asset, side: p.direction, open: false, r: p.r, by: "Paper desk", detail: p.reason ?? "closed" })),
    ...bot.map((t): DeskTrade => ({ at: iso(t.closedAt), source: "bot", asset: t.asset, side: t.direction, open: false, r: typeof t.r === "number" ? t.r : null, by: t.source === "bot" ? (t.indicators?.[0] ?? "your bot") : "by hand", detail: t.account ?? "" })),
  ].filter((t) => t.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);

  return { agents, activity: activity.slice(0, 40), trades, generatedAt: new Date(now).toISOString() };
}

/* ---------------- The walk-in trading floor (joe, 30 Dec 2026) ---------------- */

export interface FloorTicker { symbol: string; intervalMin: number; last: number; changePct: number; at: string }
export interface TradeOfDay {
  asset: string; direction: "long" | "short"; indicators: string;
  /** How the Lab scores this setup on your bots' trades. */
  expectancy: number; trades: number; winRate: number; verdict: string;
  /** A plan to look at, never an order: entry at the last close, stop 1.5 ATR away, target 2R. */
  plan: { entry: number; stop: number; target: number; from: string } | null;
}
export interface TradingFloor extends TradingDesk {
  ticker: FloorTicker[];
  tradeOfDay: TradeOfDay | null;
  paperAccount: { startUsd: number; totalUsd: number; closed: number; totalR: number };
  news: DeskEvent[];
}

const PAPER_START_USD = 10_000;
const round = (x: number, d: number) => { const k = 10 ** d; return Math.round(x * k) / k; };
const decimals = (p: number) => (p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : 5);
const baseOf = (s: string) => s.toUpperCase().replace(/(USDT|USDC|USD|PERP)$/, "");

type Candle = [number, number, number, number, number];
/** Average true range over the last n candles. */
export function lastAtr(c: readonly Candle[], n = 14): number {
  if (c.length < 2) return 0;
  const from = Math.max(1, c.length - n);
  let sum = 0;
  for (let i = from; i < c.length; i++) {
    const [, , h, l] = c[i]!; const pc = c[i - 1]![4];
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return sum / (c.length - from);
}

/** The Lab's best setup, with a plan drawn from the latest candles of that coin when the backtest agent has them. */
export function pickTradeOfDay(setups: ReadonlyArray<{ asset: string; indicators: string; expectancy: number; trades: number; winRate: number; verdict: string; unit: string }>, directions: Map<string, "long" | "short">, candles: Map<string, { candles: Candle[]; intervalMin: number }>): TradeOfDay | null {
  const best = setups.filter((s) => s.unit === "R" && s.expectancy > 0 && s.trades >= 10)
    .sort((a, b) => (a.verdict === "keep" ? 0 : 1) - (b.verdict === "keep" ? 0 : 1) || b.expectancy - a.expectancy)[0];
  if (!best) return null;
  const direction = directions.get(`${best.asset}|${best.indicators}`) ?? "long";
  const mk = candles.get(baseOf(best.asset));
  let plan: TradeOfDay["plan"] = null;
  if (mk && mk.candles.length > 15) {
    const last = mk.candles.at(-1)![4];
    const a = lastAtr(mk.candles);
    if (a > 0) {
      const d = decimals(last), sign = direction === "long" ? 1 : -1;
      plan = { entry: round(last, d), stop: round(last - sign * 1.5 * a, d), target: round(last + sign * 3 * a, d), from: `last ${mk.intervalMin}m close` };
    }
  }
  return { asset: best.asset, direction, indicators: best.indicators, expectancy: best.expectancy, trades: best.trades, winRate: best.winRate, verdict: best.verdict, plan };
}

export async function tradingFloor(db: Queryable, opts: Parameters<typeof tradingDesk>[1]): Promise<TradingFloor> {
  const desk = await tradingDesk(db, opts);
  const latest = (await db.query<{ symbol: string; interval_min: number; created_at: Date; candles: Candle[] }>(
    `SELECT DISTINCT ON (symbol) symbol, interval_min, created_at, candles FROM backtest_batches ORDER BY symbol, created_at DESC LIMIT 16`)).rows;
  const ticker: FloorTicker[] = latest.flatMap((b) => {
    const c = Array.isArray(b.candles) ? b.candles : [];
    if (c.length < 2) return [];
    const last = c.at(-1)!;
    const dayAgo = c.find((x) => x[0] >= last[0] - 86_400_000) ?? c[0]!;
    return [{ symbol: b.symbol, intervalMin: b.interval_min, last: round(last[4], decimals(last[4])), changePct: round(((last[4] - dayAgo[4]) / dayAgo[4]) * 100, 2), at: iso(new Date(last[0])) }];
  });
  const candles = new Map(latest.map((b) => [baseOf(b.symbol), { candles: Array.isArray(b.candles) ? b.candles : [], intervalMin: b.interval_min }]));

  const pb = (await db.query<{ playbook: { keep?: unknown[]; testing?: unknown[] } }>("SELECT playbook FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1")).rows[0]?.playbook;
  const setups = ([...(pb?.keep ?? []), ...(pb?.testing ?? [])] as Array<{ asset: string; indicators: string; expectancy: number; trades: number; winRate: number; verdict: string; unit: string }>)
    .filter((s) => s && typeof s.asset === "string" && typeof s.expectancy === "number");
  // Which way the bots mostly trade each setup.
  const dirRows = (await db.query<{ k: string; dir: "long" | "short" }>(
    `SELECT k, dir FROM (SELECT (trade->>'asset') || '|' || coalesce(trade->'indicators'->>0, '') AS k, trade->>'direction' AS dir, count(*) AS n,
            row_number() OVER (PARTITION BY (trade->>'asset') || '|' || coalesce(trade->'indicators'->>0, '') ORDER BY count(*) DESC) AS rn
       FROM trading_lab_trades WHERE trade->>'direction' IN ('long','short') GROUP BY 1, 2) x WHERE rn = 1`)).rows;
  const tradeOfDay = pickTradeOfDay(setups, new Map(dirRows.map((r) => [r.k, r.dir])), candles);

  const paper = (await db.query<{ n: string; usd: string | null; r: string | null }>("SELECT count(*) AS n, sum(pnl_usd) AS usd, sum(r) AS r FROM paper_closes")).rows[0]!;
  const paperAccount = { startUsd: PAPER_START_USD, totalUsd: round(PAPER_START_USD + Number(paper.usd ?? 0), 2), closed: Number(paper.n), totalR: round(Number(paper.r ?? 0), 2) };

  // The news wall: what the markets are doing (from the backtest agent's candles) and the village's big moves.
  const moves: DeskEvent[] = ticker.filter((t) => Math.abs(t.changePct) >= 1).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 4)
    .map((t) => ({ at: t.at, agent: "Market Intel", tone: t.changePct > 0 ? "good" as const : "bad" as const, text: `${baseOf(t.symbol)} ${t.changePct > 0 ? "up" : "down"} ${Math.abs(t.changePct).toFixed(1)}% over the last day, now ${t.last}` }));
  const big = desk.activity.filter((e) => e.tone !== "info" || /approved|rebuilt/i.test(e.text)).slice(0, 6);
  const news = [...moves, ...big].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);

  return { ...desk, ticker, tradeOfDay, paperAccount, news };
}
