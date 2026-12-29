import type { PaperBrief, PaperIdea, Town } from "./town.js";

/**
 * The Paper Trader (Trading OS, Phase 7). Reads the Trading Lab's kept and
 * promising setups with recent public prices, and proposes up to three paper
 * trades by a fixed rule in code (pickByRules, no model call). The Town checks every idea against fixed rules at the live price
 * and opens only the valid ones; it closes them later by itself. Paper only:
 * there is no broker, no key and no order anywhere in this path.
 */

/** Drop ideas that do not fit the brief before asking the Town, and keep the rest within the limits. */
export function fitIdeas(ideas: PaperIdea[], b: PaperBrief): PaperIdea[] {
  const known = new Set(b.setups.map((s) => `${s.asset}|${s.indicators}`));
  const seen = new Set<string>();
  const room = Math.max(0, Math.min(b.rules.perTask - b.mine.length, b.rules.maxOpen - b.open.length));
  return ideas
    .map((i) => ({ ...i, asset: i.asset.trim().toUpperCase(), indicators: i.indicators.trim(), thesis: i.thesis.trim().slice(0, 1000) }))
    .filter((i) => known.has(`${i.asset}|${i.indicators}`) && i.thesis.length >= 10 && i.stop > 0 && i.target > 0)
    .filter((i) => (seen.has(i.asset) ? false : (seen.add(i.asset), true)))
    .slice(0, room);
}

/**
 * The desk's rule for picking paper trades, in code (joe's "smart split", 20 Dec 2026): it used to be a
 * model call per look (USD 1.48 for 23 looks on 20 Dec) for what is a fixed recipe. Free, the same every
 * time, and easy to check:
 * - trend: the live price is above its 24-hour average and that average is above the one before it
 *   (long), or the other way round (short). Anything else is a range: no trade.
 * - stop just beyond the last 24 hours' low (long) or high (short), never closer than the desk's
 *   minimum; a stop further than the desk's maximum means no trade.
 * - target at 2R (inside the desk's reward-to-risk limits).
 * - kept setups first, then by expectancy; never a pattern the Lab remembers as losing; one per coin.
 */
export const RULE_RR = 2;
/** The fewest trades a Lab setup needs behind it before the desk will paper-trade it. */
export const MIN_SETUP_TRADES = 5;
/** A stop closer than the desk's minimum is set this much beyond it. */
export const RULE_STOP_GAP = 1.05;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (x: number, price: number) => {
  const d = Math.max(2, 5 - Math.floor(Math.log10(Math.abs(price) || 1)));
  return Number(x.toFixed(d));
};

/** The reason the rule writes with a trade. The Auditor's free check (paper-check.ts) rebuilds it. */
export function ruleThesis(direction: "long" | "short", average: string, swing: string, rr: number, s: Omit<PaperBrief["setups"][number], "recentExpectancy">): string {
  const long = direction === "long";
  return `Rule pick: price ${long ? "above" : "below"} a ${long ? "rising" : "falling"} 24-hour average (${average}); stop beyond the 24-hour ${long ? "low" : "high"} (${swing}), target ${rr}R. Setup record: ${s.trades} trades, win rate ${(s.winRate * 100).toFixed(0)}%, expectancy ${s.expectancy} ${s.unit} (${s.verdict}).`;
}

/** Every reason the rule gives for leaving a coin alone; keep in step with the skip(...) lines below. */
export const SKIP_REASON = /^[A-Z0-9]+(?:: (?:no live price\.|only \d+ trade\(s\) behind the setup; the desk needs at least \d+\.|not enough hourly candles \(\d+\)\.|no clear trend \(price [\d.e-]+, 24h average [\d.e-]+\); the rule waits\.|price is past the 24-hour (?:low|high)\.|the stop beyond the 24-hour swing would be [\d.]+% away, too wide\.)| (?:long|short): the Lab remembers this as a losing pattern\.)$/;

export function pickByRules(b: PaperBrief): { ideas: PaperIdea[]; skipped: string[] } {
  // One reason per coin: the first one the rule gives.
  const skippedBy = new Map<string, string>();
  const skip = (asset: string, reason: string) => { if (!skippedBy.has(asset)) skippedBy.set(asset, reason); };
  const ideas: PaperIdea[] = [];
  const busy = new Set([...b.open, ...b.mine].map((p) => p.asset));
  const market = new Map(b.markets.map((m) => [m.asset, m]));
  const rr = Math.min(b.rules.maxRR, Math.max(b.rules.minRR, RULE_RR));
  const order = [...b.setups].sort((x, y) => Number(y.verdict === "keep") - Number(x.verdict === "keep") || y.expectancy - x.expectancy);
  for (const s of order) {
    if (busy.has(s.asset) || ideas.some((i) => i.asset === s.asset)) continue;
    if (s.trades < MIN_SETUP_TRADES) { skip(s.asset, `${s.asset}: only ${s.trades} trade(s) behind the setup; the desk needs at least ${MIN_SETUP_TRADES}.`); continue; }
    const m = market.get(s.asset);
    if (!m) { skip(s.asset, `${s.asset}: no live price.`); continue; }
    const c = m.candles1h.slice(-48);
    if (c.length < 30) { skip(s.asset, `${s.asset}: not enough hourly candles (${c.length}).`); continue; }
    const closes = c.map((k) => k[4]);
    const now = avg(closes.slice(-24));
    const before = avg(closes.slice(0, closes.length - 24));
    const price = m.price;
    const direction: "long" | "short" | null = price > now && now > before ? "long" : price < now && now < before ? "short" : null;
    if (!direction) { skip(s.asset, `${s.asset}: no clear trend (price ${price}, 24h average ${round(now, price)}); the rule waits.`); continue; }
    if (b.avoid.some((a) => a.asset === s.asset && a.indicators === s.indicators && a.direction === direction)) {
      skip(s.asset, `${s.asset} ${direction}: the Lab remembers this as a losing pattern.`);
      continue;
    }
    const last = c.slice(-24);
    const swing = direction === "long" ? Math.min(...last.map((k) => k[3])) : Math.max(...last.map((k) => k[2]));
    let stop = direction === "long" ? swing * 0.999 : swing * 1.001;
    const minGap = price * b.rules.minStop * RULE_STOP_GAP;
    if (Math.abs(price - stop) < minGap) stop = direction === "long" ? price - minGap : price + minGap;
    const gap = Math.abs(price - stop);
    if ((direction === "long" && stop >= price) || (direction === "short" && stop <= price)) { skip(s.asset, `${s.asset}: price is past the 24-hour ${direction === "long" ? "low" : "high"}.`); continue; }
    if (gap / price > b.rules.maxStop * 0.98) { skip(s.asset, `${s.asset}: the stop beyond the 24-hour swing would be ${(100 * gap / price).toFixed(1)}% away, too wide.`); continue; }
    const target = direction === "long" ? price + rr * gap : price - rr * gap;
    ideas.push({
      asset: s.asset, direction, indicators: s.indicators, stop: round(stop, price), target: round(target, price),
      thesis: ruleThesis(direction, String(round(now, price)), String(round(swing, price)), rr, s),
    });
  }
  // A coin the desk trades is not also listed as skipped.
  const skipped = [...skippedBy].filter(([asset]) => !ideas.some((i) => i.asset === asset)).map(([, reason]) => reason);
  return { ideas, skipped };
}

/** The owner's note for a rule-based look: what opened, what the rule skipped, and that it is paper. */
export function rulesSummary(ideas: PaperIdea[], skipped: string[]): string {
  const title = ideas.length ? `# Paper desk: ${ideas.length} paper trade(s) by the desk's rule` : "# Paper desk: no paper trade this time";
  const opened = ideas.map((i) => `- ${i.asset} ${i.direction} (${i.indicators}): stop ${i.stop}, target ${i.target}. ${i.thesis}`).join("\n");
  const skip = skipped.slice(0, 8).map((x) => `- ${x}`).join("\n");
  return [
    title,
    "These are paper trades only: nothing reaches a broker. The desk picks them with a fixed rule (trend on the 24-hour average, stop beyond the 24-hour swing, target 2R) instead of a model call.",
    opened && `## Proposed\n${opened}`,
    skip && `## Skipped\n${skip}`,
    "The rule changes its mind when the trend turns: a long needs the price above a rising 24-hour average, a short the reverse.",
  ].filter(Boolean).join("\n\n");
}

export interface PaperResult { costUsd: number; log: string[]; outcome: string }

export async function runPaper(town: Town, taskId: string): Promise<PaperResult> {
  const log: string[] = [];
  const task = await town.task(taskId);
  if (task.status === "assigned") await town.move(taskId, "in_progress");
  const brief = await town.paperBrief(taskId);
  if (!brief.enabled) throw new Error("The paper desk is switched off (PAPER=off), so the Paper Trader cannot price trades.");

  const costUsd = 0; // no model call on the paper desk any more
  let summary: string;
  if (brief.look === false) {
    // joe: set stop and target once, then wait. The Town closes trades by itself at no cost; look again after one closes.
    summary = `# Waiting on open paper trades\n\n${brief.open.length} paper trade(s) are open with their stop and target set. The Town watches them for free and asks the desk to look again as soon as one closes. Paper trades only.`;
    log.push(`Waiting: ${brief.open.length} paper trade(s) open, none closed since the last look. No model call.`);
  } else if (!brief.setups.length || !brief.markets.length) {
    summary = `# No paper trades this time\n\n${!brief.setups.length ? "The Trading Lab has no kept or promising single-coin setups yet, so there is nothing to test." : "No live prices could be read for the Lab's setups."} These would be paper trades only.`;
    log.push("Nothing to test: no setups or no prices.");
  } else {
    // Rules in code, no model call (see pickByRules).
    await town.progress(taskId, "Checking the Lab's setups against the desk's rules");
    const picked = pickByRules(brief);
    const ideas = fitIdeas(picked.ideas, brief);
    summary = rulesSummary(ideas, picked.skipped);
    for (const x of picked.skipped) log.push(`Skipped ${x}`);
    if (ideas.length) {
      await town.progress(taskId, `Opening ${ideas.length} paper trade(s)`);
      const r = await town.openPaper(taskId, ideas);
      for (const p of r.opened) log.push(`Opened paper ${p.direction} ${p.asset} at ${p.entry} (stop ${p.stop}, target ${p.target}).`);
      for (const x of r.refused) log.push(`Refused ${x.direction} ${x.asset}: ${x.problems.join(" ")}`);
      if (r.refused.length) summary += `\n\n## Refused by the Town's rules\n${r.refused.map((x) => `- ${x.asset} ${x.direction}: ${x.problems.join(" ")}`).join("\n")}`;
    } else log.push("No paper trades proposed.");
  }

  await town.progress(taskId, "Handing in for review");
  await town.submitPaper(taskId, summary.length >= 20 ? summary : `${summary}\n\nPaper trades only.`);
  await town.move(taskId, "review");
  return { costUsd, log, outcome: "Handed in for review." };
}
