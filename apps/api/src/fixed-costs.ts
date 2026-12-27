import type pg from "pg";
import { recordAudit } from "./audit.js";
import { withTransaction, type Db } from "./db.js";

/**
 * Costs that come back every month or year. The owner enters one once and the Town books it in the ledger
 * on each of its days. It only records: nothing here pays, orders or cancels anything, so it also runs
 * during the emergency stop, like the ledger itself. Model calls are never entered here: those are booked
 * call by call already.
 */
export type CostEvery = "month" | "year";
export const MAX_FIXED = 50;
/** A first day longer ago than this is more likely a typing mistake than a bill to catch up on. */
export const MAX_BACK_DAYS = 366;
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The first date of the series after a date (all YYYY-MM-DD, UTC). A day a month doesn't have becomes its last day. */
export function nextDate(first: string, every: CostEvery, after: string): string {
  const [y, m, d] = first.split("-").map(Number) as [number, number, number];
  const step = every === "month" ? 1 : 12;
  const at = (n: number) => iso(Date.UTC(y, m - 1 + n * step, Math.min(d, new Date(Date.UTC(y, m + n * step, 0)).getUTCDate())));
  const [ay, am] = after.split("-").map(Number) as [number, number];
  let n = Math.max(0, Math.floor(((ay - y) * 12 + am - m) / step));
  while (at(n) <= after) n++;
  return at(n);
}

interface Row { id: string; name: string; department_id: string | null; amount: string; currency: string; every: CostEvery; first_on: string; next_on: string }

async function bookDue(tx: pg.PoolClient, now: Date, only: string | null): Promise<{ name: string; day: string }[]> {
  const today = iso(now.getTime());
  const due = (await tx.query<Row>(
    `SELECT id, name, department_id, amount::text, currency, every, first_on::text, next_on::text FROM fixed_costs
      WHERE ended_at IS NULL AND next_on <= $1 AND ($2::uuid IS NULL OR id = $2) ORDER BY next_on FOR UPDATE`, [today, only])).rows;
  const out: { name: string; day: string }[] = [];
  for (const c of due) {
    let day = c.next_on;
    // Each date is its own bill, so days missed while the PC was off are all booked. The reference allows each only once.
    for (; day <= today; day = nextDate(c.first_on, c.every, day)) {
      const r = await tx.query<{ id: string }>(
        `INSERT INTO ledger_entries (department_id, kind, status, amount, currency, source, external_ref, product, note, recorded_by, occurred_at)
         VALUES ($1, 'cost', 'actual', $2, $3, $4, $5, $6, 'Booked by the Town on its day, at the price the owner entered.', 'system:fixed-costs', $7)
         ON CONFLICT (external_ref) WHERE external_ref IS NOT NULL DO NOTHING RETURNING id`,
        [c.department_id, c.amount, c.currency, `Fixed cost entered by the owner: ${c.name}`, `fixed:${c.id}:${day}`, c.name, `${day}T00:00:00Z`]);
      if (!r.rows[0]) continue;
      out.push({ name: c.name, day });
      await recordAudit(tx, { actorType: "system", action: "ledger.record", targetType: "department", targetId: c.department_id ?? "town", args: { entryId: r.rows[0].id, kind: "cost", status: "actual", amount: Number(c.amount), currency: c.currency, fixedCost: c.id, day }, outcome: "succeeded" });
    }
    await tx.query("UPDATE fixed_costs SET next_on = $2 WHERE id = $1", [c.id, day]);
  }
  return out;
}

export const bookFixedCosts = (db: Db, now = new Date()) => withTransaction(db, (tx) => bookDue(tx, now, null));

export interface FixedCostInput { name: string; departmentId: string | null; amount: number; currency: "EUR" | "USD"; every: CostEvery; firstOn: string }

export async function addFixedCost(tx: pg.PoolClient, ownerId: string, b: FixedCostInput, now = new Date()): Promise<{ id: string; booked: number } | { error: string; code: number }> {
  if (Date.parse(b.firstOn) < now.getTime() - MAX_BACK_DAYS * DAY) return { error: "first_day_is_too_long_ago", code: 400 };
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('fixed-costs'))");
  if (b.departmentId && !(await tx.query("SELECT 1 FROM departments WHERE id = $1 AND status <> 'archived'", [b.departmentId])).rowCount) return { error: "department_not_found", code: 404 };
  if ((await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM fixed_costs WHERE ended_at IS NULL")).rows[0]!.n >= MAX_FIXED) return { error: "too_many_fixed_costs", code: 409 };
  const id = (await tx.query<{ id: string }>(
    "INSERT INTO fixed_costs (name, department_id, amount, currency, every, first_on, next_on) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id",
    [b.name, b.departmentId, b.amount, b.currency, b.every, b.firstOn])).rows[0]!.id;
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "money.fixed.add", targetType: "department", targetId: b.departmentId ?? "town", args: { id, name: b.name, amount: b.amount, currency: b.currency, every: b.every, firstOn: b.firstOn }, outcome: "succeeded" });
  return { id, booked: (await bookDue(tx, now, id)).length };
}

export async function endFixedCost(tx: pg.PoolClient, ownerId: string, id: string): Promise<boolean> {
  const r = (await tx.query<{ name: string; department_id: string | null }>("UPDATE fixed_costs SET ended_at = now() WHERE id = $1 AND ended_at IS NULL RETURNING name, department_id", [id])).rows[0];
  if (!r) return false;
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "money.fixed.end", targetType: "department", targetId: r.department_id ?? "town", args: { id, name: r.name }, outcome: "succeeded" });
  return true;
}

/** The fixed costs, and what the Town must earn in a month to pay for itself: those plus the whole model budget. */
export async function fixedCosts(db: Db, usdPerEur: number) {
  const costs = (await db.query<{ id: string; name: string; departmentId: string | null; amount: number; currency: string; every: CostEvery; nextOn: string }>(
    `SELECT id, name, department_id AS "departmentId", amount::float AS amount, currency, every, next_on::text AS "nextOn" FROM fixed_costs WHERE ended_at IS NULL ORDER BY next_on, created_at`)).rows;
  const cap = (await db.query<{ usd: number }>("SELECT limit_amount::float AS usd FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic' AND period = 'monthly' AND currency = 'USD' AND status = 'active' LIMIT 1")).rows[0]?.usd ?? 0;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const fixedEur = r2(costs.reduce((a, c) => a + (c.currency === "USD" ? c.amount / usdPerEur : c.amount) / (c.every === "year" ? 12 : 1), 0));
  const modelsEur = r2(cap / usdPerEur);
  return { costs, breakEven: { fixedEur, modelsEur, neededEur: r2(fixedEur + modelsEur) } };
}
