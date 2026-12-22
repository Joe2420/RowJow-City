import type { Queryable } from "./db.js";

/**
 * Starts a new month on every monthly budget whose period began before this
 * month: spend and holds go back to 0. Safe to call any time and from several
 * places, since a budget that is already in this month is left alone.
 *
 * Call it before anything reads a monthly budget. It used to run only inside
 * the gateway, so on the 1st the autopilot's budget pace and the costs screen
 * still saw last month's spend until some agent made a call (17 Dec 2026).
 */
export async function rollMonthlyBudgets(db: Queryable): Promise<number> {
  const r = await db.query(
    `UPDATE budgets SET spent_actual = 0, committed = 0, period_start = date_trunc('month', now())::date, updated_at = now()
      WHERE period = 'monthly' AND period_start < date_trunc('month', now())::date`,
  );
  return r.rowCount ?? 0;
}
