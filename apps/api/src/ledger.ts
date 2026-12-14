import type { Queryable } from "./db.js";

/**
 * Income stage E1: profit and loss per department, built from the ledger and
 * from the costs already in cost_entries (the department_money view).
 *
 * Only "actual" rows count towards net. Forecast and pending rows are kept in
 * their own columns and never mixed in. Money joe puts in (owner_transfer)
 * and savings found (avoided_cost) are shown but are not income.
 * Everything is reported in EUR; USD rows are converted at USD_PER_EUR.
 */

export interface MoneyFigures {
  revenue: number;
  costs: number;
  internalIn: number;
  internalOut: number;
  /** revenue - costs + internalIn - internalOut, actual rows only. */
  net: number;
  avoidedCost: number;
  ownerTransfers: number;
  forecastRevenue: number;
  forecastCosts: number;
}

export interface DepartmentPnl {
  departmentId: string | null;
  name: string;
  parentId: string | null;
  /** This department's own rows. */
  own: MoneyFigures;
  /** Its own rows plus every sub-department's (equal to own when it has none). */
  total: MoneyFigures;
  /** Net over the 30 days before `to`, own plus sub-departments, actual only. */
  trailing30Net: number;
  /** green: earning, red: losing, grey: about zero over the last 30 days. */
  sign: "green" | "grey" | "red";
}

/**
 * The bots' results from the journal's trades feed (Trading Lab's copy).
 * joe's bots trade on demo accounts only, so this is paper money: shown as
 * evidence of what works per pair, never counted as income. A plain sum of
 * each trade's pnl in its account's currency (accounts can differ), not converted.
 */
export interface PaperResults {
  departmentId: string | null;
  label: "paper";
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  pnl: number;
  /** Bot trades whose account text says real or live. Still not income until the feed marks accounts reliably. */
  markedReal: number;
  byAsset: { asset: string; trades: number; winRate: number; pnl: number }[];
}

export interface PnlReport {
  currency: "EUR";
  usdPerEur: number;
  from: string;
  to: string;
  departments: DepartmentPnl[];
  town: MoneyFigures;
  paper: PaperResults;
}

/** Bot trades closed in the period, from Trading Lab's copy of the feed. Read only. */
export async function paperResults(db: Queryable, from: Date, to: Date): Promise<PaperResults> {
  const lab = (await db.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Trading Lab' LIMIT 1")).rows[0]?.id ?? null;
  const rows = (await db.query<{ asset: string; trades: string; wins: string; losses: string; pnl: string | null; real: string }>(
    `SELECT trade->>'asset' AS asset, count(*) AS trades,
            count(*) FILTER (WHERE trade->>'outcome' = 'win') AS wins,
            count(*) FILTER (WHERE trade->>'outcome' = 'loss') AS losses,
            sum((trade->>'pnl')::numeric) AS pnl,
            count(*) FILTER (WHERE trade->>'account' ~* '(real|live)') AS real
       FROM trading_lab_trades
      WHERE closed_at >= $1 AND closed_at < $2 AND COALESCE(trade->>'source', 'bot') = 'bot'
      GROUP BY 1 ORDER BY sum((trade->>'pnl')::numeric) DESC NULLS LAST`, [from, to],
  )).rows;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const rate = (w: number, l: number) => (w + l ? r2((w / (w + l)) * 100) : 0);
  let trades = 0, wins = 0, losses = 0, pnl = 0, markedReal = 0;
  const byAsset = rows.map((r) => {
    const t = Number(r.trades), w = Number(r.wins), l = Number(r.losses), p = Number(r.pnl ?? 0);
    trades += t; wins += w; losses += l; pnl += p; markedReal += Number(r.real);
    return { asset: r.asset ?? "?", trades: t, winRate: rate(w, l), pnl: r2(p) };
  });
  return { departmentId: lab, label: "paper", trades, wins, losses, winRate: rate(wins, losses), pnl: r2(pnl), markedReal, byAsset };
}

const zero = (): MoneyFigures => ({
  revenue: 0, costs: 0, internalIn: 0, internalOut: 0, net: 0, avoidedCost: 0, ownerTransfers: 0, forecastRevenue: 0, forecastCosts: 0,
});

function add(a: MoneyFigures, b: MoneyFigures): MoneyFigures {
  const out = zero();
  for (const k of Object.keys(out) as (keyof MoneyFigures)[]) out[k] = a[k] + b[k];
  return out;
}

function round(f: MoneyFigures): MoneyFigures {
  const out = zero();
  for (const k of Object.keys(out) as (keyof MoneyFigures)[]) out[k] = Math.round(f[k] * 100) / 100;
  return out;
}

interface SumRow { department_id: string | null; kind: string; status: string; currency: string; amount: string }

/** Adds one aggregated row (in EUR) to a department's figures. */
export function apply(f: MoneyFigures, kind: string, status: string, eur: number): void {
  if (status !== "actual") {
    if (kind === "revenue") f.forecastRevenue += eur;
    else if (kind === "cost") f.forecastCosts += eur;
    return;
  }
  switch (kind) {
    case "revenue": f.revenue += eur; break;
    case "cost": f.costs += eur; break;
    case "internal_credit": f.internalIn += eur; break;
    case "internal_debit": f.internalOut += eur; break;
    case "avoided_cost": f.avoidedCost += eur; break;
    case "owner_transfer": f.ownerTransfers += eur; break;
  }
  f.net = f.revenue - f.costs + f.internalIn - f.internalOut;
}

async function sums(db: Queryable, from: Date, to: Date): Promise<SumRow[]> {
  return (await db.query<SumRow>(
    `SELECT department_id, kind, status, currency, sum(amount)::text AS amount
       FROM department_money WHERE occurred_at >= $1 AND occurred_at < $2
      GROUP BY 1, 2, 3, 4`, [from, to],
  )).rows;
}

/** Profit and loss for every department between `from` (inclusive) and `to` (exclusive). */
export async function departmentPnl(db: Queryable, from: Date, to: Date, usdPerEur: number): Promise<PnlReport> {
  const depts = (await db.query<{ id: string; name: string; parent_id: string | null }>(
    "SELECT id, name, parent_id FROM departments WHERE status <> 'archived' ORDER BY parent_id NULLS FIRST, name",
  )).rows;
  const toEur = (r: SumRow) => (r.currency === "USD" ? Number(r.amount) / usdPerEur : Number(r.amount));

  const own = new Map<string | null, MoneyFigures>([[null, zero()], ...depts.map((d) => [d.id, zero()] as const)]);
  for (const r of await sums(db, from, to)) {
    const f = own.get(r.department_id) ?? own.get(null)!;
    apply(f, r.kind, r.status, toEur(r));
  }
  const trailing = new Map<string | null, MoneyFigures>([[null, zero()], ...depts.map((d) => [d.id, zero()] as const)]);
  for (const r of await sums(db, new Date(to.getTime() - 30 * 86_400_000), to)) {
    const f = trailing.get(r.department_id) ?? trailing.get(null)!;
    apply(f, r.kind, r.status, toEur(r));
  }

  // Each department's total = its own rows plus all its descendants'.
  const children = new Map<string, string[]>();
  for (const d of depts) if (d.parent_id) children.set(d.parent_id, [...(children.get(d.parent_id) ?? []), d.id]);
  const rollUp = (m: Map<string | null, MoneyFigures>, id: string, seen = new Set<string>()): MoneyFigures => {
    if (seen.has(id)) return zero();
    seen.add(id);
    return (children.get(id) ?? []).reduce((acc, c) => add(acc, rollUp(m, c, seen)), m.get(id) ?? zero());
  };

  const sign = (net: number): DepartmentPnl["sign"] => (net >= 0.005 ? "green" : net <= -0.005 ? "red" : "grey");

  const rows: DepartmentPnl[] = depts.map((d) => {
    const t30 = rollUp(trailing, d.id);
    return {
      departmentId: d.id,
      name: d.name,
      parentId: d.parent_id,
      own: round(own.get(d.id)!),
      total: round(rollUp(own, d.id)),
      trailing30Net: Math.round(t30.net * 100) / 100,
      sign: sign(t30.net),
    };
  });
  const townT30 = trailing.get(null)!;
  rows.push({
    departmentId: null, name: "Town (shared)", parentId: null,
    own: round(own.get(null)!), total: round(own.get(null)!),
    trailing30Net: Math.round(townT30.net * 100) / 100, sign: sign(townT30.net),
  });
  const town = round([...own.values()].reduce(add, zero()));
  return { currency: "EUR", usdPerEur, from: from.toISOString(), to: to.toISOString(), departments: rows, town, paper: await paperResults(db, from, to) };
}

/** First instant of a month (UTC) and of the next one, from "YYYY-MM" or the current month. */
export function monthRange(month?: string, now = new Date()): { from: Date; to: Date } {
  const [y, m] = month ? month.split("-").map(Number) as [number, number] : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
}

export const eur = (n: number) => `EUR ${n.toFixed(2)}`;
