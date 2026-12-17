import { DuckDBInstance, type DuckDBAppender, type DuckDBConnection } from "@duckdb/node-api";
import { setupIndicators } from "./score.js";
import type { Trade } from "./types.js";

/**
 * Trade history analysis with DuckDB (MIT), an in-process analytics database.
 * The Lab's trades are loaded into an in-memory table, then sliced by hour,
 * weekday, direction, timeframe, session, account and holding time, and each
 * setup gets its worst drawdown and losing streak. The same table can be
 * saved as Parquet for any other tool, and queried with plain SQL.
 *
 * Read-only: nothing here writes to the Town database or to the bot. Once the
 * trades are loaded, file and network access is switched off, so ad-hoc SQL
 * can only see the trades table.
 *
 * Imported as "@rowjow/trading-lab/explore" so the rest of the package stays
 * free of the native DuckDB module.
 */

export interface GroupRow {
  group: string;
  trades: number;
  winRate: number;
  /** Trades that carry an R result; avgR and totalR use only those. */
  withR: number;
  avgR: number | null;
  totalR: number;
  pnl: number;
}
export interface Breakdown { by: string; title: string; rows: GroupRow[] }
export interface SetupRisk {
  setup: string;
  trades: number;
  totalR: number;
  /** Deepest fall from a running high, in R (0 or negative). */
  maxDrawdownR: number;
  /** Most losses in a row. */
  worstLosingStreak: number;
}

export interface TradeDb {
  readonly trades: number;
  breakdowns(): Promise<Breakdown[]>;
  setupRisk(minTrades?: number): Promise<SetupRisk[]>;
  /** Plain SQL over the `trades` table. Only reading is allowed. */
  query(sql: string, maxRows?: number): Promise<Array<Record<string, unknown>>>;
  close(): void;
}

export interface ExploreOptions {
  /** Hours and weekdays are read in this time zone (joe: Luxembourg). */
  timeZone?: string;
  /** Save the trades table here as Parquet before locking file access. */
  parquetPath?: string;
}

const COLUMNS = [
  ["id", "VARCHAR"], ["asset", "VARCHAR"], ["direction", "VARCHAR"], ["opened_at", "VARCHAR"], ["closed_at", "VARCHAR"],
  ["pnl", "DOUBLE"], ["r", "DOUBLE"], ["outcome", "VARCHAR"], ["setup", "VARCHAR"], ["indicators", "VARCHAR"],
  ["timeframe", "VARCHAR"], ["session", "VARCHAR"], ["account", "VARCHAR"], ["source", "VARCHAR"],
  ["hour_local", "DOUBLE"], ["weekday_local", "VARCHAR"], ["hold_minutes", "DOUBLE"],
] as const;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function localParts(iso: string, timeZone: string): { hour: number | null; weekday: string | null } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { hour: null, weekday: null };
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(d);
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  return { hour: Number.isFinite(hour) ? hour : null, weekday: parts.find((p) => p.type === "weekday")?.value ?? null };
}

function put(a: DuckDBAppender, v: string | number | null): void {
  if (v === null || (typeof v === "number" && !Number.isFinite(v))) a.appendNull();
  else if (typeof v === "number") a.appendDouble(v);
  else a.appendVarchar(v);
}

export async function openTradeDb(trades: readonly Trade[], opts: ExploreOptions = {}): Promise<TradeDb> {
  const timeZone = opts.timeZone ?? "Europe/Luxembourg";
  const instance = await DuckDBInstance.create(":memory:");
  const db: DuckDBConnection = await instance.connect();
  try {
    await db.run(`CREATE TABLE trades (${COLUMNS.map(([n, t]) => `${n} ${t}`).join(", ")})`);
    const a = await db.createAppender("trades");
    for (const t of trades) {
      const { hour, weekday } = localParts(t.openedAt, timeZone);
      const hold = (Date.parse(t.closedAt) - Date.parse(t.openedAt)) / 60_000;
      const row: Array<string | number | null> = [
        t.id, t.asset, t.direction, t.openedAt, t.closedAt, t.pnl, t.r, t.outcome, setupIndicators(t) || "(none)", t.indicators.join(" + "),
        t.timeframe, t.session, t.account, t.source, hour, weekday, Number.isFinite(hold) && hold >= 0 ? hold : null,
      ];
      for (const v of row) put(a, v);
      a.endRow();
    }
    a.closeSync();
    if (opts.parquetPath) {
      await db.run(`COPY (SELECT * FROM trades ORDER BY closed_at) TO '${opts.parquetPath.replace(/'/g, "''")}' (FORMAT parquet)`);
    }
    // From here on, SQL sees only the trades table: no files, no network, and the settings stay locked.
    await db.run("SET enable_external_access = false");
    await db.run("SET autoinstall_known_extensions = false");
    await db.run("SET autoload_known_extensions = false");
    await db.run("SET lock_configuration = true");
  } catch (e) {
    db.closeSync();
    instance.closeSync();
    throw e;
  }

  const rows = async (sql: string) => (await db.runAndReadAll(sql)).getRowObjectsJson() as Array<Record<string, unknown>>;
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

  const group = async (by: string, expr: string, title: string, order = "trades DESC"): Promise<Breakdown> => {
    const out = await rows(`
      SELECT ${expr} AS grp, count(*) AS trades,
             avg(CASE WHEN outcome = 'win' THEN 1 ELSE 0 END) AS win_rate,
             count(r) AS with_r, avg(r) AS avg_r, coalesce(sum(r), 0) AS total_r, coalesce(sum(pnl), 0) AS pnl,
             min(${by === "hour" ? "hour_local" : by === "weekday" ? `list_position(${sqlList(WEEKDAYS)}, weekday_local)` : by === "hold" ? "hold_minutes" : "0"}) AS sort_key
      FROM trades GROUP BY grp ORDER BY ${order}`);
    return {
      by, title,
      rows: out.map((r) => ({
        group: String(r.grp ?? "unknown"), trades: Number(r.trades), winRate: Number(r.win_rate), withR: Number(r.with_r),
        avgR: num(r.avg_r), totalR: Number(r.total_r), pnl: Number(r.pnl),
      })),
    };
  };

  return {
    trades: trades.length,
    async breakdowns() {
      return [
        await group("hour", "lpad(CAST(CAST(hour_local AS INTEGER) AS VARCHAR), 2, '0') || ':00'", `Hour the trade opened (${timeZone})`, "sort_key NULLS LAST"),
        await group("weekday", "coalesce(weekday_local, 'unknown')", `Weekday the trade opened (${timeZone})`, "sort_key NULLS LAST"),
        await group("direction", "direction", "Long or short"),
        await group("timeframe", "coalesce(timeframe, 'not set')", "Timeframe"),
        await group("session", "coalesce(session, 'not set')", "Session"),
        await group("account", "coalesce(account, 'none')", "Account"),
        await group("source", "source", "Bot or manual"),
        await group("hold", `CASE WHEN hold_minutes IS NULL THEN 'unknown' WHEN hold_minutes < 15 THEN 'under 15 min' WHEN hold_minutes < 60 THEN '15-60 min'
                              WHEN hold_minutes < 240 THEN '1-4 hours' WHEN hold_minutes < 1440 THEN '4-24 hours' ELSE 'over a day' END`, "How long the trade was held", "sort_key NULLS LAST"),
      ];
    },
    async setupRisk(minTrades = 10) {
      const out = await rows(`
        WITH ordered AS (
          SELECT setup, closed_at, id, coalesce(r, 0) AS r, outcome,
                 sum(coalesce(r, 0)) OVER (PARTITION BY setup ORDER BY closed_at, id ROWS UNBOUNDED PRECEDING) AS equity,
                 row_number() OVER (PARTITION BY setup ORDER BY closed_at, id) AS n,
                 row_number() OVER (PARTITION BY setup, outcome = 'loss' ORDER BY closed_at, id) AS m
          FROM trades WHERE r IS NOT NULL
        ), peaks AS (
          SELECT *, greatest(0, max(equity) OVER (PARTITION BY setup ORDER BY closed_at, id ROWS UNBOUNDED PRECEDING)) AS peak FROM ordered
        ), streaks AS (
          SELECT setup, count(*) AS len FROM peaks WHERE outcome = 'loss' GROUP BY setup, n - m
        )
        SELECT p.setup, count(*) AS trades, sum(p.r) AS total_r, min(p.equity - p.peak) AS max_dd,
               coalesce((SELECT max(len) FROM streaks s WHERE s.setup = p.setup), 0) AS worst_streak
        FROM peaks p GROUP BY p.setup HAVING count(*) >= ${Math.max(1, Math.floor(minTrades))}
        ORDER BY max_dd ASC`);
      return out.map((r) => ({
        setup: String(r.setup), trades: Number(r.trades), totalR: Number(r.total_r),
        maxDrawdownR: Math.min(0, Number(r.max_dd)), worstLosingStreak: Number(r.worst_streak),
      }));
    },
    async query(sql: string, maxRows = 200) {
      const trimmed = sql.trim().replace(/;+\s*$/, "");
      if (!/^(select|with|from|describe|summarize|show)\b/i.test(trimmed) || trimmed.includes(";")) {
        throw new Error("Only one SELECT (or WITH, FROM, DESCRIBE, SUMMARIZE) query at a time.");
      }
      const out = await rows(`SELECT * FROM (${trimmed}) LIMIT ${Math.max(1, Math.floor(maxRows))}`).catch(async (e: Error) => {
        // DESCRIBE and SUMMARIZE can't be wrapped in a subquery.
        if (/^(describe|summarize|show)\b/i.test(trimmed)) return rows(trimmed);
        throw e;
      });
      return out;
    },
    close() {
      db.closeSync();
      instance.closeSync();
    },
  };
}

function sqlList(xs: readonly string[]): string {
  return `[${xs.map((x) => `'${x}'`).join(", ")}]`;
}
