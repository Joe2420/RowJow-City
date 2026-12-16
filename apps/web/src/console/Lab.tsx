import { useEffect, useState } from "react";
import { api, type LabPlaybook, type LabResearch, type SetupScore } from "../api";
import { useTown } from "../store";

/**
 * What the bots' demo trades show so far, per pair: strategies that work
 * (keep), ones still being tried (testing), ones dropped (dump), and losing
 * conditions the bot remembers to avoid. Read only; the Town never trades.
 */

const pct = (x: number) => `${Math.round((x > 1 ? x : x * 100))}%`;
const exp = (s: SetupScore) => `${s.expectancy >= 0 ? "+" : ""}${s.expectancy.toFixed(2)}${s.unit === "R" ? " R" : ""}`;

function Setups({ title, list, note }: { title: string; list: SetupScore[]; note: string }) {
  return (
    <>
      <h3>{title} ({list.length})</h3>
      {list.length ? (
        <table>
          <thead><tr><th>Pair</th><th>Strategy</th><th className="num">Trades</th><th className="num">Won</th><th className="num">Per trade</th></tr></thead>
          <tbody>
            {list.slice(0, 12).map((s) => (
              <tr key={`${s.asset}|${s.indicators}`} title={s.reason}>
                <td>{s.asset}</td><td>{s.indicators}</td><td className="num">{s.trades}</td><td className="num">{pct(s.winRate)}</td><td className="num">{exp(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">{note}</p>}
    </>
  );
}

const sr = (x: number | null) => (x === null ? "n/a" : `${x >= 0 ? "+" : ""}${x.toFixed(2)} R`);
const READY: Record<string, string> = { ready: "Ready", forward_testing: "Forward test", failed_forward: "Failed forward test", not_yet: "Not yet" };

/** Which bots have earned a tiny real account, and which filters held up on trades the Lab never learned from. */
function Research({ r }: { r: LabResearch }) {
  const shown = r.readiness.filter((x) => x.status !== "not_yet");
  const closest = r.readiness.filter((x) => x.status === "not_yet").slice(0, 3);
  return (
    <>
      <h3>Ready for a tiny real account?</h3>
      <p className="muted">Advice only. A bot must pass on trades it never learned from, keep drawdown and losing runs small, then keep winning in a forward test. Switching to real money is your call in the app; the Town never trades.</p>
      {shown.length || closest.length ? (
        <table>
          <thead><tr><th>Bot</th><th>Coins</th><th>Status</th><th className="num">Trades</th><th className="num">Per trade</th><th className="num">Unseen</th><th className="num">Worst drawdown</th><th>Why</th></tr></thead>
          <tbody>
            {[...shown.slice(0, 12), ...(shown.length ? [] : closest)].map((x) => (
              <tr key={`${x.bot}|${x.asset}`}>
                <td>{x.bot}</td><td>{x.asset === "ALL" ? "all" : x.asset}</td><td><strong>{READY[x.status]}</strong></td>
                <td className="num">{x.stats.trades}</td><td className="num">{sr(x.stats.expectancy)}</td><td className="num">{sr(x.checkExp)}</td>
                <td className="num">{x.stats.maxDrawdownR.toFixed(1)} R</td><td><small>{x.reasons.join("; ")}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No bot with enough trades yet.</p>}
      {!shown.length && closest.length ? <p className="muted">Nothing has passed yet; these are the closest.</p> : null}
      <h3>Filters tried ({r.filters.filter((f) => f.result === "helps").length} help)</h3>
      {r.filters.length ? (
        <ul>{r.filters.slice(0, 10).map((f, i) => (
          <li key={i}><strong>{f.result === "helps" ? "Helps" : f.result === "too_early" ? "Too early" : "No help"}</strong>: {f.family}, {f.filter} (keeps {pct(f.keeps)}): {sr(f.checkExp)} on unseen trades vs {sr(f.checkExpWithout)} without</li>
        ))}</ul>
      ) : <p className="muted">No filter looked worth trying yet.</p>}
    </>
  );
}

export function LabEvidence() {
  const pnl = useTown((s) => s.pnl);
  const [p, setP] = useState<LabPlaybook | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    // An older API (or an unexpected answer) shows "no playbook yet" instead of breaking the console.
    api.playbook().then((x) => { if (live) setP(x && Array.isArray(x.playbook?.keep) ? x : null); }, () => { if (live) setP(null); });
    return () => { live = false; };
  }, [pnl?.paper?.trades]);
  const paper = pnl?.paper;
  return (
    <section className="pnl" aria-label="Bot evidence">
      <h2>What the bots' demo trades show</h2>
      <p className="muted">Demo accounts only: evidence of what works on which pair, never counted as income.</p>
      {paper && paper.trades ? (
        <p>
          This month: {paper.trades} bot trades, {paper.winRate.toFixed(0)}% won, paper result {paper.pnl >= 0 ? "+" : ""}{paper.pnl.toFixed(2)} (each account's own currency).
          {paper.markedReal ? ` ${paper.markedReal} say "real" or "live" in the account name; they're still not counted until the feed marks accounts reliably.` : ""}
        </p>
      ) : null}
      {p === undefined ? null : !p ? (
        <p className="muted">No playbook yet. It appears after the Lab reads the trades feed.</p>
      ) : (
        <>
          <p className="muted">Playbook from {new Date(p.created_at).toLocaleString()}, built from {p.trades_seen} trades.</p>
          {p.playbook.research ? <Research r={p.playbook.research} /> : null}
          <Setups title="Works, keep using" list={p.playbook.keep} note="Nothing has proven itself yet (a strategy needs 20 trades)." />
          <Setups title="Still testing" list={p.playbook.testing ?? []} note="Nothing in testing." />
          <Setups title="Dropped" list={p.playbook.dump ?? []} note="Nothing dropped." />
          <h3>Remembered losses, avoid ({(p.playbook.avoid ?? []).length})</h3>
          {p.playbook.avoid?.length ? (
            <ul>{p.playbook.avoid.slice(0, 12).map((a, i) => (
              <li key={i}>{a.asset} · {a.indicators} · {a.direction}{a.timeframe ? ` · ${a.timeframe}` : ""}{a.session ? ` · ${a.session}` : ""}: lost {a.losses} of {a.trades}</li>
            ))}</ul>
          ) : <p className="muted">No losing pattern repeated often enough yet.</p>}
        </>
      )}
    </section>
  );
}
