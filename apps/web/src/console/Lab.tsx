import { useEffect, useState } from "react";
import { api, type LabPlaybook, type SetupScore } from "../api";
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
