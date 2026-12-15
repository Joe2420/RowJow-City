import { useEffect, useState } from "react";
import { api, type PaperDeskView, type PaperPosition } from "../api";
import { useTown } from "../store";
import { PaperChart } from "./PaperChart";

/**
 * Trading OS paper desk: paper trades on the Lab's best setups, priced from
 * public market data and closed by the Town at the stop, the target or after
 * 48 hours. Paper only: no broker, no key, no order.
 */

const r = (x: number | null | undefined) => (x === null || x === undefined ? "" : `${x >= 0 ? "+" : ""}${x.toFixed(2)} R`);
const signed = (x: number) => `${x >= 0 ? "+" : ""}${x}`;
const when = (s: string | null) => (s ? new Date(s).toLocaleString() : "");
const REASON: Record<string, string> = { stop: "stopped out", target: "hit target", time: "timed out", owner: "closed by you" };

export function PaperDesk() {
  const [desk, setDesk] = useState<PaperDeskView | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const setError = useTown((s) => s.setError);
  const select = useTown((s) => s.select);
  const load = () => api.paperDesk().then((x) => setDesk(x && Array.isArray(x.open) ? x : null), () => setDesk(null));
  useEffect(() => {
    void load();
    // Every 15 seconds, so a newly opened or closed paper trade shows up quickly.
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, []);
  if (desk === undefined) return null;
  if (!desk) return <p className="muted">The paper desk is not available yet.</p>;
  const s = desk.stats;
  const sh = desk.shadow;
  const unit = sh.unit === "R" ? " R" : "";
  return (
    <section className="pnl" aria-label="Paper desk">
      <h2>Paper trading desk</h2>
      <p className="muted">Paper only: tests the Lab's best setups on live public prices, risking a notional {desk.rules.riskUsd} dollars (1R) per trade. Nothing is ever sent to a broker.</p>
      {!desk.enabled ? <p className="muted">Switched off (PAPER=off in .env).</p> : null}
      <p>
        {s.trades ? `${s.trades} closed, ${Math.round(s.winRate * 100)}% won, total ${r(s.totalR)} (paper ${s.pnlUsd.toFixed(0)} dollars). ` : "No closed paper trades yet. "}
        <button disabled={busy || !desk.enabled} onClick={async () => {
          setBusy(true);
          try { const out = await api.runPaperDesk(); select({ kind: "task", id: out.taskId }); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
        }}>Ask the desk for paper trades</button>
      </p>
      <h3>Open ({desk.open.length})</h3>
      {desk.open.length ? (
        <table>
          <thead><tr><th>Pair</th><th>Side</th><th>Setup</th><th className="num">Entry</th><th className="num">Stop</th><th className="num">Target</th><th className="num">Now</th><th /></tr></thead>
          <tbody>
            {desk.open.map((p) => (
              <tr key={p.id} title={p.thesis}>
                <td>{p.asset}</td><td>{p.direction}</td><td>{p.indicators}</td>
                <td className="num">{p.entry}</td><td className="num">{p.stop}</td><td className="num">{p.target}</td>
                <td className="num">{r(p.openR)}</td>
                <td><button className="link" onClick={async () => { try { await api.closePaper(p.id); await load(); } catch (e) { setError((e as Error).message); } }}>Close</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No open paper trades. The desk looks for new ones after a trade closes, so it spends no credits while it waits.</p>}
      {desk.open.map((p) => (
        <div key={`chart-${p.id}`}>
          <p><strong>{p.asset} {p.direction}</strong> <span className="muted">opened {when(p.openedAt)}: {p.thesis}</span></p>
          <PaperChart p={p} />
        </div>
      ))}
      <h3>Closed ({desk.closed.length})</h3>
      {desk.closed.length ? (
        <table>
          <thead><tr><th>Pair</th><th>Side</th><th>Setup</th><th className="num">Result</th><th>How</th><th>When</th></tr></thead>
          <tbody>
            {desk.closed.slice(0, 15).map((p: PaperPosition) => (
              <tr key={p.id} title={p.thesis}>
                <td>{p.asset}</td><td>{p.direction}</td><td>{p.indicators}</td><td className="num">{r(p.r)}</td><td>{REASON[p.reason ?? ""] ?? p.reason}</td><td>{when(p.closedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">Nothing closed yet.</p>}
      <h3>Does the Lab's playbook help the bot?</h3>
      {sh.trades ? (
        <p>
          Since the first playbook the bot took {sh.trades} trades ({signed(sh.allResult)}{unit}). The playbook would have allowed {sh.followed} ({signed(sh.followedResult)}{unit}) and skipped {sh.skipped} ({signed(sh.skippedResult)}{unit}).
        </p>
      ) : <p className="muted">No bot trades since the Lab's first playbook yet.</p>}
    </section>
  );
}
