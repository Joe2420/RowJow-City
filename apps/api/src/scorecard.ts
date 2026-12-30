import type pg from "pg";

/**
 * The Townhall's look back (joe, 16 Dec 2026: "think ahead of what worked,
 * what can be improved, make the necessary agents work on it and self
 * improve").
 *
 * Everything here is built from records only, with no model call:
 *   - a scorecard per department for a period (finished, sent back, rejected,
 *     blocked, spend), stored with each Townhall so the next one can compare;
 *   - a check of every decision approved earlier: did the work get done, and
 *     did the number it was meant to move actually move?
 *   - the focus for a department's next improvement task: its weakest number.
 */

export const MEASURES = ["finished", "sentBack", "rejected", "blockedNow", "costPerFinishedUsd"] as const;
export type Measure = (typeof MEASURES)[number];

/** Plain-language names, and which way is better. */
export const MEASURE_INFO: Record<Measure, { label: string; better: "up" | "down" }> = {
  finished: { label: "results finished", better: "up" },
  sentBack: { label: "results sent back", better: "down" },
  rejected: { label: "results rejected", better: "down" },
  blockedNow: { label: "tasks blocked", better: "down" },
  costPerFinishedUsd: { label: "model cost per finished result", better: "down" },
};

export interface Scorecard {
  departmentId: string;
  name: string;
  /** Tasks that reached approved (or completed) in the period. */
  finished: number;
  /** Times work was sent back to be redone (by the Auditor or by joe). */
  sentBack: number;
  rejected: number;
  cancelled: number;
  /** Right now, not over the period. */
  blockedNow: number;
  openNow: number;
  spendUsd: number;
  /** null when nothing was finished. */
  costPerFinishedUsd: number | null;
  /** Share of reviews that sent the work back; null with no reviews. */
  sendBackRate: number | null;
}

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/** One scorecard per department that has agents or tasks, over [since, until). */
export async function computeScorecards(db: pg.PoolClient | pg.Pool, since: Date, until: Date, departmentId?: string): Promise<Scorecard[]> {
  const r = await db.query<{
    id: string; name: string; finished: string; sent_back: string; rejected: string; cancelled: string;
    blocked_now: string; open_now: string; spend: string;
  }>(
    `WITH moves AS (
       SELECT t.department_id, e.args_summary->>'from' AS from_s, e.args_summary->>'to' AS to_s
         FROM audit_events e JOIN tasks t ON t.id::text = e.target_id
        WHERE e.action = 'task.transition' AND e.outcome = 'succeeded' AND e.target_type = 'task'
          AND e.occurred_at >= $1 AND e.occurred_at < $2
     )
     SELECT d.id, d.name,
            (SELECT count(*) FROM moves m WHERE m.department_id = d.id AND m.to_s = 'approved') AS finished,
            (SELECT count(*) FROM moves m WHERE m.department_id = d.id AND m.to_s = 'in_progress' AND m.from_s IN ('review','approved','completed')) AS sent_back,
            (SELECT count(*) FROM moves m WHERE m.department_id = d.id AND m.to_s = 'rejected') AS rejected,
            (SELECT count(*) FROM moves m WHERE m.department_id = d.id AND m.to_s = 'cancelled') AS cancelled,
            (SELECT count(*) FROM tasks t WHERE t.department_id = d.id AND t.status = 'blocked') AS blocked_now,
            (SELECT count(*) FROM tasks t WHERE t.department_id = d.id AND t.status IN ('ready','assigned','in_progress','review')) AS open_now,
            (SELECT COALESCE(sum(c.amount), 0) FROM cost_entries c JOIN tasks t ON t.id = c.task_id
              WHERE t.department_id = d.id AND c.kind = 'actual' AND c.currency = 'USD' AND c.occurred_at >= $1 AND c.occurred_at < $2) AS spend
       FROM departments d
      WHERE d.status <> 'archived' AND ($3::uuid IS NULL OR d.id = $3)
        AND (EXISTS (SELECT 1 FROM agents a WHERE a.department_id = d.id AND a.status = 'active')
             OR EXISTS (SELECT 1 FROM tasks t WHERE t.department_id = d.id))
      ORDER BY d.name`,
    [since, until, departmentId ?? null],
  );
  return r.rows.map((x) => {
    const finished = Number(x.finished);
    const sentBack = Number(x.sent_back);
    const spendUsd = round(Number(x.spend));
    return {
      departmentId: x.id,
      name: x.name,
      finished,
      sentBack,
      rejected: Number(x.rejected),
      cancelled: Number(x.cancelled),
      blockedNow: Number(x.blocked_now),
      openNow: Number(x.open_now),
      spendUsd,
      costPerFinishedUsd: finished ? round(spendUsd / finished) : null,
      sendBackRate: finished + sentBack ? round(sentBack / (finished + sentBack), 3) : null,
    };
  });
}

/** Each department's scorecard from the most recent earlier Townhall that stored one. */
export async function previousScorecards(db: pg.PoolClient, beforeMeetingId: string): Promise<Map<string, Scorecard>> {
  const r = await db.query<{ department_id: string; metrics: Scorecard }>(
    `SELECT DISTINCT ON (s.department_id) s.department_id, s.metrics
       FROM townhall_scorecards s JOIN townhall_meetings m ON m.id = s.meeting_id
      WHERE s.meeting_id <> $1 AND m.status = 'closed'
      ORDER BY s.department_id, m.created_at DESC`, [beforeMeetingId],
  );
  return new Map(r.rows.map((x) => [x.department_id, x.metrics]));
}

export function measureValue(c: Scorecard, m: Measure): number | null {
  return c[m];
}

/** "better", "worse" or "same" for one number, or null when either side is missing. */
export function direction(m: Measure, before: number | null, after: number | null): "better" | "worse" | "same" | null {
  if (before === null || after === null || before === undefined || after === undefined) return null;
  if (Math.abs(after - before) < 1e-9) return "same";
  const up = after > before;
  return (MEASURE_INFO[m].better === "up") === up ? "better" : "worse";
}

const fmt = (m: Measure, v: number | null) => (v === null ? "n/a" : m === "costPerFinishedUsd" ? `$${v.toFixed(2)}` : String(v));

function cardLine(c: Scorecard, prev: Scorecard | undefined): string {
  const parts = (["finished", "sentBack", "rejected", "blockedNow", "costPerFinishedUsd"] as Measure[]).map((m) => {
    const now = measureValue(c, m);
    const before = prev ? measureValue(prev, m) : null;
    const d = direction(m, before, now);
    const arrow = d === "better" ? " ▲ better" : d === "worse" ? " ▼ worse" : "";
    return `${MEASURE_INFO[m].label} ${fmt(m, now)}${prev && before !== null ? ` (was ${fmt(m, before)}${arrow})` : ""}`;
  });
  return `- **${c.name}**: ${parts.join("; ")}; spent $${c.spendUsd.toFixed(2)}.`;
}

export type CheckOutcome = "worked" | "done" | "no_change" | "failed" | "stuck" | "too_early";
const FINAL: CheckOutcome[] = ["worked", "done", "no_change", "failed"];
/** Open follow-up work older than this counts as stuck. */
export const STUCK_AFTER_DAYS = 14;

export interface DecisionCheck { proposalId: string; title: string; department: string; outcome: CheckOutcome; body: string }

/**
 * Checks every decision approved at an earlier Townhall that has no final
 * check yet: the follow-up task's state, and the number it was meant to move.
 */
export async function checkDecisions(tx: pg.PoolClient, meetingId: string, now: Scorecard[], at = new Date()): Promise<DecisionCheck[]> {
  const rows = (await tx.query<{
    id: string; meeting_id: string; title: string; department_id: string; department: string; measure: Measure | null;
    decided_at: Date; task_status: string | null;
  }>(
    `SELECT p.id, p.meeting_id, p.title, p.department_id, d.name AS department, p.measure, p.decided_at, t.status AS task_status
       FROM townhall_proposals p
       JOIN townhall_meetings m ON m.id = p.meeting_id AND m.status = 'closed'
       JOIN departments d ON d.id = p.department_id
       LEFT JOIN tasks t ON t.id = p.follow_up_task_id
      WHERE p.decision = 'approved' AND p.meeting_id <> $1
        AND NOT EXISTS (SELECT 1 FROM townhall_decision_checks c WHERE c.proposal_id = p.id AND c.outcome = ANY($2))
      ORDER BY p.decided_at`, [meetingId, FINAL],
  )).rows;
  const out: DecisionCheck[] = [];
  for (const p of rows) {
    let outcome: CheckOutcome;
    let body: string;
    const status = p.task_status ?? "none";
    if (status === "approved" || status === "completed") {
      if (p.measure) {
        const base = (await tx.query<{ metrics: Scorecard }>(
          "SELECT metrics FROM townhall_scorecards WHERE meeting_id = $1 AND department_id = $2", [p.meeting_id, p.department_id],
        )).rows[0]?.metrics;
        const cur = now.find((c) => c.departmentId === p.department_id);
        const before = base ? measureValue(base, p.measure) : null;
        const after = cur ? measureValue(cur, p.measure) : null;
        const d = direction(p.measure, before, after);
        outcome = d === "better" ? "worked" : d === null ? "done" : "no_change";
        body = `Done. ${MEASURE_INFO[p.measure].label}: ${fmt(p.measure, before)} before, ${fmt(p.measure, after)} now${d === "better" ? ", better" : d === "worse" ? ", worse" : d === "same" ? ", no change" : ""}.`;
      } else {
        outcome = "done";
        body = "Done. No number was named for it, so only completion is checked.";
      }
    } else if (status === "rejected" || status === "cancelled" || status === "none") {
      outcome = "failed";
      body = status === "none" ? "No follow-up task was created." : `The follow-up task was ${status}.`;
    } else {
      const days = (at.getTime() - new Date(p.decided_at).getTime()) / 86_400_000;
      outcome = days > STUCK_AFTER_DAYS ? "stuck" : "too_early";
      body = `Still ${status.replace("_", " ")} after ${Math.floor(days)} day(s)${outcome === "stuck" ? ": stuck, find out why or cancel it" : ""}.`;
    }
    await tx.query("INSERT INTO townhall_decision_checks (meeting_id, proposal_id, outcome, body) VALUES ($1,$2,$3,$4)", [meetingId, p.id, outcome, body]);
    out.push({ proposalId: p.id, title: p.title, department: p.department, outcome, body });
  }
  return out;
}

const OUTCOME_LABEL: Record<CheckOutcome, string> = {
  worked: "Worked", done: "Done", no_change: "Done, but the number did not improve", failed: "Did not happen", stuck: "Stuck", too_early: "Too early to tell",
};

/** The "What worked, what didn't" agenda item. */
export function reviewText(cards: Scorecard[], prev: Map<string, Scorecard>, checks: DecisionCheck[]): string {
  const lines = ["Built from records only. ▲ and ▼ compare with the last Townhall.", "", "Scorecards:"];
  if (!cards.length) lines.push("- No department has agents or tasks yet.");
  for (const c of cards) lines.push(cardLine(c, prev.get(c.departmentId)));

  const better: string[] = [];
  const worse: string[] = [];
  for (const c of cards) {
    const p = prev.get(c.departmentId);
    if (!p) continue;
    for (const m of MEASURES) {
      const d = direction(m, measureValue(p, m), measureValue(c, m));
      if (d === "better") better.push(`${c.name}: ${MEASURE_INFO[m].label}`);
      if (d === "worse") worse.push(`${c.name}: ${MEASURE_INFO[m].label}`);
    }
  }
  const worked = checks.filter((c) => c.outcome === "worked" || c.outcome === "done");
  const notWorked = checks.filter((c) => c.outcome === "no_change" || c.outcome === "failed" || c.outcome === "stuck");
  lines.push("", "What worked:");
  if (!better.length && !worked.length) lines.push("- Nothing measurable yet.");
  lines.push(...better.map((b) => `- ${b} improved`), ...worked.map((c) => `- ${c.title} (${c.department}): ${c.body}`));
  lines.push("", "What didn't:");
  if (!worse.length && !notWorked.length) lines.push("- Nothing flagged.");
  lines.push(...worse.map((w) => `- ${w} got worse`), ...notWorked.map((c) => `- ${c.title} (${c.department}): ${OUTCOME_LABEL[c.outcome]}. ${c.body}`));
  const early = checks.filter((c) => c.outcome === "too_early");
  if (early.length) lines.push("", `Still running: ${early.map((c) => `${c.title} (${c.department})`).join("; ")}.`);
  lines.push("", "Propose work that fixes what didn't work or builds on what did, and name the number it should move.");
  return lines.join("\n");
}

export interface Focus { title: string; purpose: string; measure: Measure | null }

/** A department's next improvement: its weakest number, with the evidence. */
export async function improveFocus(db: pg.PoolClient, departmentId: string, name: string, at = new Date()): Promise<Focus> {
  const since = new Date(at.getTime() - 14 * 86_400_000);
  const card = (await computeScorecards(db, since, at, departmentId))[0];
  const ask = "Do not spend money, publish, post, send messages or create accounts. If the fix needs any of that, describe it so the Townhall can bring it to joe.";
  // Whole notes (4,000 characters at most): cut off after 600, both improvement tasks of 29 Dec 2026 guessed at the rest and failed review.
  const notes = (await db.query<{ title: string; notes: string }>(
    `SELECT t.title, t.reviewer_outcome->>'notes' AS notes FROM tasks t
      WHERE t.department_id = $1 AND t.reviewer_outcome->>'verdict' IN ('changes_requested','rejected') AND btrim(t.reviewer_outcome->>'notes') <> '' AND t.updated_at >= $2
      ORDER BY t.updated_at DESC LIMIT 3`, [departmentId, since],
  )).rows.map((n) => `Review notes on "${n.title}": ${n.notes}`);
  // Without notes to learn from there is nothing to find out.
  if (notes.length && card && card.sentBack >= 1 && (card.sendBackRate ?? 0) >= 0.25) {
    return {
      title: `Improve ${name}: fewer results sent back`,
      measure: "sentBack",
      purpose: [
        `In the last 14 days ${card.sentBack} result(s) were sent back and ${card.finished} finished. Find the most common reason in the review notes below and fix that cause in how this department works, so the next result passes first time.`,
        ...notes,
        ask,
      ].join("\n\n"),
    };
  }
  if (notes.length && card && card.rejected >= 1) {
    return {
      title: `Improve ${name}: learn from rejected work`,
      measure: "rejected",
      purpose: [`${card.rejected} result(s) were rejected in the last 14 days. Read why in the review notes below, write down what to do differently, and redo the most useful one the better way.`, ...notes, ask].join("\n\n"),
    };
  }
  if (card && card.finished >= 2 && card.costPerFinishedUsd !== null && card.costPerFinishedUsd > 0.5) {
    return {
      title: `Improve ${name}: same quality for less`,
      measure: "costPerFinishedUsd",
      purpose: [`Each finished result cost about $${card.costPerFinishedUsd.toFixed(2)} in model calls over the last 14 days. Find where the work repeats itself or reads more than it needs, and do the next task with fewer calls.`, ask].join("\n\n"),
    };
  }
  const last = (await db.query<{ title: string }>(
    "SELECT title FROM tasks WHERE department_id = $1 AND status IN ('approved','completed') ORDER BY updated_at DESC LIMIT 1", [departmentId],
  )).rows[0];
  return {
    title: last ? `Improve ${name}: build on "${last.title.slice(0, 80)}"` : `Improve ${name}: deliver a first finished result`,
    measure: "finished",
    purpose: [
      last
        ? `The last finished work here was "${last.title}". Take the most useful next step from it that makes this department better or helps the Town earn, and finish it.`
        : `${name} has not finished anything yet. Pick the smallest useful result this department can deliver with its own tools and finish it.`,
      "Real income comes only from the trading bots, so the best ideas help them: better evidence, better research, better tools.",
      ask,
    ].join("\n\n"),
  };
}
