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

/**
 * Gives back every hold. A model call holds its worst-case price while it
 * runs; when the PC is switched off in the middle, nobody releases it and the
 * Town would think that money is spent until the month ends. Only for when the
 * API starts: there is one API, so no call can be running then. Calls sent at
 * half price (half-price.ts) go on at the provider, so their holds stay.
 */
export async function releaseHolds(db: Queryable): Promise<number> {
  // Cut off before the provider confirmed it: nobody knows its id, so it is asked again.
  await db.query("DELETE FROM model_batches WHERE status = 'sending'");
  return (await db.query(
    `WITH held AS (SELECT b.id, COALESCE(sum((h->>'amount')::numeric), 0) AS amount FROM budgets b
                     LEFT JOIN (SELECT jsonb_array_elements(holds) AS h FROM model_batches WHERE status = 'waiting') w ON (w.h->>'id')::uuid = b.id GROUP BY b.id)
     UPDATE budgets b SET committed = LEAST(b.committed, held.amount), updated_at = now() FROM held WHERE held.id = b.id AND b.committed > held.amount`)).rowCount ?? 0;
}
