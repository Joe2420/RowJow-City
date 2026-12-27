import { useEffect, useState } from "react";
import { api, type TownNow as Now } from "../api";
import { useTown } from "../store";

const DAY = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const TIME = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const KIND: Record<Now["running"][number]["kind"], string> = { video: "Video", task: "Working", review: "With the Auditor", townhall: "Townhall", answers: "Waiting" };
const eur = (n: number) => `${n < 0 ? "−" : ""}€${Math.abs(n).toFixed(2)}`;

function moment(at: string): string {
  const d = new Date(at);
  // A date without a time, such as the 1st of the month, is a day and not a moment.
  if (at.includes("T00:00:00")) return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d);
  return `${DAY.format(d)}, ${TIME.format(d)}`;
}
function ago(at: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60_000));
  return min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`;
}

/** The top of the console: what runs, whether a restart is safe, what comes next and how the weeks went. */
export function TownNow() {
  const select = useTown((s) => s.select);
  const tasks = useTown((s) => s.tasks);
  const [now, setNow] = useState<Now | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    const load = () => api.townNow().then((n) => { if (!gone && Array.isArray(n?.running)) { setNow(n); setFailed(false); } }, () => { if (!gone) setFailed(true); });
    // Events come in bursts, so a moment later is soon enough.
    const soon = setTimeout(() => void load(), 300);
    const timer = setInterval(() => void load(), 30_000);
    return () => { gone = true; clearTimeout(soon); clearInterval(timer); };
  }, [tasks]);

  if (!now) return failed ? <section className="now"><h2>The Town now</h2><p className="muted">The overview can't be loaded right now.</p></section> : null;
  const weeks = [...now.weeks].reverse();
  return (
    <section className="now" aria-label="The Town now">
      <h2>The Town now</h2>
      {failed ? <p className="state-bad">The Town doesn't answer. This is how it was at {TIME.format(new Date(now.at))}.</p> : null}
      <p><strong>Can it restart now?</strong> <span className={now.restart.ok ? "state-ok" : "state-bad"}>{now.restart.ok ? now.restart.why : `Better wait. ${now.restart.why}`}</span></p>
      <div className="now-parts">
        <div>
          <h3>Running ({now.running.length})</h3>
          {now.running.length ? (
            <ul>{now.running.map((r, i) => (
              <li key={r.taskId ?? `${r.kind}${i}`}>
                {r.taskId ? <button className="link" onClick={() => select({ kind: "task", id: r.taskId! })}>{r.title}</button> : r.title}
                <small className="muted"> {[KIND[r.kind], r.who, r.since ? ago(r.since) : null].filter(Boolean).join(" · ")}</small>
              </li>
            ))}</ul>
          ) : <p className="muted">Nothing is running.</p>}
          <h3>Finished in the last 7 days</h3>
          {now.done.length ? (
            <ul>{now.done.map((d) => <li key={d.taskId}><button className="link" onClick={() => select({ kind: "task", id: d.taskId })}>{d.title}</button></li>)}</ul>
          ) : <p className="muted">No task was finished.</p>}
        </div>
        <div>
          <h3>Coming up</h3>
          <ul>{now.next.map((n, i) => (
            <li key={i}><strong>{n.what}</strong>{n.when ? <span> · {moment(n.when)}</span> : null}<small className="muted now-why">{n.why}</small></li>
          ))}</ul>
        </div>
        <div>
          <h3>Week by week</h3>
          <div className="now-weeks"><table>
            <thead><tr><th>Week of</th><th className="num">Finished</th><th className="num">Sent back</th><th className="num">Models</th><th className="num">Videos</th><th className="num">Views</th></tr></thead>
            <tbody>{weeks.map((w) => (
              <tr key={w.week}><td>{new Date(`${w.week}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" })}</td><td className="num">{w.finished}</td><td className="num">{w.back}</td><td className="num">${w.costUsd.toFixed(2)}</td><td className="num">{w.posted}</td><td className="num">{w.views.toLocaleString()}</td></tr>
            ))}</tbody>
          </table></div>
          <p><strong>Getting better? {now.trend.word[0]!.toUpperCase() + now.trend.word.slice(1)}.</strong> <span className="muted">{now.trend.said}</span></p>
          <p><strong>Money this month:</strong> earned {eur(now.money.revenue)}, spent {eur(now.money.costs)}, result {eur(now.money.net)}.</p>
        </div>
      </div>
    </section>
  );
}
