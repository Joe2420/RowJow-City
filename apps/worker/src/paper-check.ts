import { RULE_RR, RULE_STOP_GAP, SKIP_REASON, rulesSummary, ruleThesis } from "./paper-trader.js";
import type { PaperBrief, PaperPosition } from "./town.js";

/**
 * The Auditor's free check of a paper desk hand-in. The desk picks trades by a fixed rule in code
 * (pickByRules), so code can check them too: was the setup on the Lab's list, did the market look the
 * way the reason says, do stop and target follow the rule, and does the note say only what the rule
 * writes. Everything is judged as it was when the trade opened, never by today's prices.
 */

/** The Town adds its own list of the opened trades to the desk's note, under this heading. */
export const PAPER_BODY_HEADING = "## Paper trades opened by the Town";

const HOUR = 3_600_000;
/** The desk reads prices a moment before the Town opens the trade, so numbers may differ this much. */
const PRICE_SLACK = 0.003;
const LEVEL_SLACK = 0.0015;
const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= Math.abs(b) * slack;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function checkTrade(p: PaperPosition, b: PaperBrief): string[] {
  const long = p.direction === "long";
  const seen = b.evidence?.find((e) => e.positionId === p.id);
  if (!seen?.setup) return [`${p.asset}: "${p.indicators}" was not on the Lab's list when the trade opened.`];
  const opened = Math.floor(new Date(p.openedAt).getTime() / HOUR) * HOUR;
  const candles = seen.candles1h.filter((k) => k[0] <= opened).slice(-48);
  if (candles.length < 30 || candles.at(-1)![0] !== opened) return [`${p.asset}: no hourly prices from when the trade opened.`];

  const problems: string[] = [];
  // The hour of opening was still running: its last price then was the entry, not where the hour ended.
  const closes = candles.map((k, i) => (i === candles.length - 1 ? p.entry : k[4]));
  const now = avg(closes.slice(-24));
  const before = avg(closes.slice(0, closes.length - 24));
  if (long ? !(p.entry > now && now > before) : !(p.entry < now && now < before)) problems.push(`${p.asset}: the trend on the 24-hour average was not ${long ? "up" : "down"}.`);

  const said = /average \(([\d.]+)\).*(?:low|high) \(([\d.]+)\), target/.exec(p.thesis);
  const saidAvg = Number(said?.[1]);
  const saidSwing = Number(said?.[2]);
  if (!said || p.thesis !== ruleThesis(p.direction, said[1]!, said[2]!, RULE_RR, seen.setup)) return [...problems, `${p.asset}: the reason does not match the desk's rule and the Lab's record.`];
  if (!near(saidAvg, now, LEVEL_SLACK)) problems.push(`${p.asset}: the reason names a 24-hour average of ${saidAvg}, the prices give ${now.toPrecision(6)}.`);

  // The swing lies between the finished hours alone and the same with the whole hour of opening.
  const side = (ks: typeof candles) => (long ? Math.min(...ks.map((k) => k[3])) : Math.max(...ks.map((k) => k[2])));
  const last = candles.slice(-24);
  const swings = [side(last), side(last.slice(0, -1))].sort((x, y) => x - y);
  if (saidSwing < swings[0]! * (1 - LEVEL_SLACK) || saidSwing > swings[1]! * (1 + LEVEL_SLACK)) problems.push(`${p.asset}: the 24-hour ${long ? "low" : "high"} was not ${saidSwing}.`);

  // Stop and target give back the price the desk worked from (the target is a fixed number of stops away).
  const price = (p.target + RULE_RR * p.stop) / (1 + RULE_RR);
  if (!near(price, p.entry, PRICE_SLACK)) problems.push(`${p.asset}: the target is not ${RULE_RR}R from the price at opening.`);
  const gap = price * b.rules.minStop * RULE_STOP_GAP;
  const beyond = long ? saidSwing * 0.999 : saidSwing * 1.001;
  const stop = long ? Math.min(beyond, price - gap) : Math.max(beyond, price + gap);
  if (!near(p.stop, stop, 0.0005)) problems.push(`${p.asset}: the stop ${p.stop} is not just beyond the 24-hour ${long ? "low" : "high"}.`);
  return problems;
}

/** The desk's note must be exactly what the rule writes for these trades: no added claims or advice. */
function checkNote(b: PaperBrief, body: string): string[] {
  const end = body.lastIndexOf(PAPER_BODY_HEADING);
  const note = (end < 0 ? body : body.slice(0, end)).trim();
  const skipped = (/## Skipped\n((?:- .*(?:\n|$))+)/.exec(note)?.[1] ?? "").split("\n").filter(Boolean).map((l) => l.slice(2));
  if (skipped.every((s) => SKIP_REASON.test(s)) && note === rulesSummary(b.mine, skipped).trim()) return [];
  return ["The note says something other than the desk's rule writes."];
}

/** What code cannot confirm about this hand-in; empty = everything checks out. */
export function checkPaper(b: PaperBrief, body: string): string[] {
  if (!b.mine.length) return ["The Town has no trades on record for this task."];
  return [...b.mine.flatMap((p) => checkTrade(p, b)), ...checkNote(b, body)];
}
