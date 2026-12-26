import { useCallback, useEffect, useState } from "react";
import { api, type AutopilotStatus, type Budget, type HalfPrice, type ServiceState, type SettingsView } from "../api";
import { useTown } from "../store";
import { AutopilotSwitches } from "./Autopilot";

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const mb = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

/** One monthly limit. Raising it lets the Town spend more, so that takes a second click. */
function BudgetRow({ b, onSave }: { b: Budget; onSave: (limit: number, warn: number) => Promise<void> }) {
  const [limit, setLimit] = useState(String(Number(b.limit_amount)));
  const [warn, setWarn] = useState(String(b.warn_at_pct));
  const [sure, setSure] = useState(false);
  const sym = b.currency === "USD" ? "$" : "€";
  const name = b.scope_type === "provider" ? `model calls (${b.scope_id})` : b.scope_type === "global" ? "the whole Town" : b.name ? b.name : `${b.scope_type} ${b.scope_id}`;
  const l = Number(limit), w = Number(warn);
  const valid = limit.trim() !== "" && l >= 0 && l <= 1000 && Number.isInteger(w) && w >= 1 && w <= 100;
  const changed = l !== Number(b.limit_amount) || w !== b.warn_at_pct;
  const save = () => { setSure(false); void onSave(l, w); };
  return (
    <form className="budget" onSubmit={(e) => { e.preventDefault(); if (!valid) return; if (l > Number(b.limit_amount)) setSure(true); else save(); }}>
      <div>Limit for {name}: <strong>{sym}{Number(b.spent_actual).toFixed(2)}</strong> used this month</div>
      <div className="row">
        <label>{sym} <input type="number" min={0} max={1000} step="any" value={limit} aria-label={`Monthly limit for ${name}`} onChange={(e) => { setLimit(e.target.value); setSure(false); }} /> a month</label>
        <label>warn at <input type="number" min={1} max={100} value={warn} aria-label={`Warn at percent for ${name}`} onChange={(e) => { setWarn(e.target.value); setSure(false); }} /> %</label>
        {sure
          ? <><button type="button" className="danger" onClick={save}>Yes, allow up to {sym}{l.toFixed(2)} a month</button><button type="button" className="small" onClick={() => setSure(false)}>Keep it</button></>
          : <button type="submit" disabled={!valid || !changed}>Save</button>}
      </div>
    </form>
  );
}

/** Frees the PC, for a game for example. The page stays open but goes offline. */
function StopForNow() {
  const setError = useTown((s) => s.setError);
  const [kept, setKept] = useState<boolean | null>(null);
  const [hours, setHours] = useState("3");
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.town().then((t) => setKept(t.kept), () => setKept(null)); }, []);
  const stop = async () => {
    setBusy(true);
    try {
      const { until } = await api.stopTown(hours ? Number(hours) : null);
      const back = until ? `starts again by itself at ${new Date(until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. To start it sooner,` : "stays off until you start it or sign in to Windows again. To start it,";
      setSaid(`The Town is stopping. It ${back} open "Start the Town" in the project folder.`);
    } catch (e) { setError((e as Error).message.replace(/_/g, " ")); setBusy(false); }
  };
  return (
    <section>
      <h2>Stop the Town for now</h2>
      <p>Frees the PC, for a game for example. The agents stop too, and go on when the Town is back.</p>
      {kept === false ? <p className="muted">This Town was started in its own window. Stop it there.</p> : kept ? (
        <div className="row">
          <select aria-label="For how long" value={hours} disabled={busy} onChange={(e) => setHours(e.target.value)}>
            {[1, 2, 3, 5, 8].map((h) => <option key={h} value={h}>for {h} hour{h === 1 ? "" : "s"}</option>)}
            <option value="">until I start it</option>
          </select>
          <button disabled={busy} onClick={() => void stop()}>Stop the Town</button>
        </div>
      ) : null}
      <p role="status">{said}</p>
    </section>
  );
}

/** Everything about how the Town runs, in one place. Keys and addresses stay in the .env file and are never shown. */
export function Settings() {
  const setError = useTown((s) => s.setError);
  const [s, setS] = useState<SettingsView | null>(null);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [auto, setAuto] = useState<AutopilotStatus | null>(null);
  const [services, setServices] = useState<ServiceState[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([api.settings(), api.costs(), api.autopilot()]);
    setS(a); setBudgets(b.budgets); setAuto(c);
  }, []);
  const check = useCallback(() => { setServices(null); api.services().then(setServices, () => setServices([])); }, []);
  useEffect(() => { load().catch((e: Error) => setError(e.message.replace(/_/g, " "))); check(); }, [load, check, setError]);

  const run = async (fn: () => Promise<unknown>, said = "") => {
    setBusy(true); setDone("");
    try { await fn(); await load(); setDone(said); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
  };
  if (!s) return <main className="console settings"><p className="muted">Loading…</p></main>;
  return (
    <main className="console settings">
      <section>
        <h2>What the Town does by itself</h2>
        {auto ? <AutopilotSwitches st={auto} busy={busy} act={(fn) => void run(fn)} /> : null}
        <p className="muted">A task may use at most {s.taskLimit.calls} calls and ${s.taskLimit.usd.toFixed(2)} before it stops and waits for you.</p>
      </section>
      <section>
        <h2>Spending limits</h2>
        {budgets.filter((b) => b.period === "monthly").map((b) => (
          <BudgetRow key={`${b.scope_type}:${b.scope_id}:${b.limit_amount}:${b.warn_at_pct}`} b={b} onSave={(limit, warnAtPct) => run(() => api.setBudgetLimit({ scopeType: b.scope_type, scopeId: b.scope_id, limit, warnAtPct }))} />
        ))}
        <p className="muted">When a limit is reached, paid work stops until the next month. A project's own budget is on the project.</p>
        {s.halfPrice?.available ? (
          <>
            <h3>Answers at half price</h3>
            <p>Claude costs half when the answer may take longer, mostly less than an hour, at most a day.</p>
            <select aria-label="What waits for half price" value={s.halfPrice.mode} disabled={busy} onChange={(e) => { const mode = e.target.value as HalfPrice; void run(() => api.setHalfPrice(mode)); }}>
              <option value="town">The Town's own work waits, my tasks don't</option>
              <option value="all">All work waits</option>
              <option value="off">Nothing waits, full price</option>
            </select>
            <p className="muted">{s.halfPrice.calls ? `Saved $${s.halfPrice.savedUsd.toFixed(2)} this month on ${s.halfPrice.calls} answer${s.halfPrice.calls === 1 ? "" : "s"}.` : "Nothing saved yet this month."}</p>
          </>
        ) : null}
      </section>
      <StopForNow />
      <section>
        <h2>Backups</h2>
        <p>{s.backups.everyHours ? `The Town makes a backup every ${s.backups.everyHours} hours while it runs, and keeps the last 14. Backups made here are kept until you delete them.` : "Automatic backups are off."}</p>
        <div className="row">
          <button disabled={busy} onClick={() => void run(() => api.backUpNow(), "Backup made.")}>Back up now</button>
          <span role="status">{done}</span>
        </div>
        {s.backups.files.length ? <ul>{s.backups.files.slice(0, 5).map((f) => <li key={f.name}>{DAY.format(new Date(f.at))} <small className="muted">{mb(f.bytes)}, {f.automatic ? "automatic" : "by hand"}</small></li>)}</ul> : <p className="muted">No backup yet.</p>}
      </section>
      <section>
        <h2>Your data</h2>
        <p>All reports as text, and tasks, projects, decisions, costs and trades as lists for Excel, in one ZIP file. Logins and keys are not in it.</p>
        <p><a className="button" href="/api/export" download>Download everything</a></p>
      </section>
      <section>
        <h2>Programs and keys</h2>
        {services ? (
          <table><tbody>{services.map((x) => (
            <tr key={x.name}><td>{x.name}<br /><small className="muted">for {x.for}</small></td><td className={x.state === "running" || x.state === "set" ? "state-ok" : x.state === "off" ? "muted" : "state-bad"}>{x.state}</td></tr>
          ))}</tbody></table>
        ) : <p className="muted">Checking…</p>}
        <div className="row"><button className="small" disabled={!services} onClick={check}>Check again</button></div>
        <p className="muted">The video programs don't have to run all the time. Addresses and keys are set in the .env file.</p>
      </section>
      <section>
        <h2>AI models</h2>
        <table><tbody>{s.models.map((m) => <tr key={m.use}><td>{m.use}</td><td>{m.model}</td></tr>)}</tbody></table>
        <p className="muted">Set in the .env file; a change needs a restart.</p>
      </section>
    </main>
  );
}
