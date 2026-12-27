import { useCallback, useEffect, useState } from "react";
import { api, type FixedCosts as Fixed } from "../api";
import { useTown } from "../store";

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const sym = (c: "EUR" | "USD") => (c === "USD" ? "$" : "€");
const today = () => new Date().toISOString().slice(0, 10);

/** Subscriptions and other bills that come back, and what the Town must earn to pay for itself. */
export function FixedCosts({ earned, onChange }: { earned: number; onChange: () => void }) {
  const departments = useTown((s) => s.departments);
  const setError = useTown((s) => s.setError);
  const [f, setF] = useState<Fixed | null>(null);
  const [form, setForm] = useState({ name: "", amount: "", currency: "EUR" as "EUR" | "USD", every: "month" as "month" | "year", firstOn: today(), departmentId: "" });
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState<string | null>(null);
  const load = useCallback(() => api.fixedCosts().then((r) => { if (Array.isArray(r?.costs)) setF(r); }, () => undefined), []);
  useEffect(() => { void load(); }, [load]);
  if (!f) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await load(); onChange(); return true; } catch (e) { setError((e as Error).message.replace(/_/g, " ")); return false; } finally { setBusy(false); setSure(null); }
  };
  const amount = Number(form.amount.replace(",", "."));
  const add = async () => {
    if (!(amount > 0)) return setError("Enter an amount above zero.");
    if (await run(() => api.addFixedCost({ ...form, name: form.name.trim(), amount, departmentId: form.departmentId || null }))) setForm({ ...form, name: "", amount: "" });
  };
  const b = f.breakEven;
  return (
    <div className="fixed-costs">
      <p><strong>To pay for itself</strong> the Town must earn €{b.neededEur.toFixed(2)} a month: €{b.fixedEur.toFixed(2)} fixed costs and €{b.modelsEur.toFixed(2)} if the whole model budget is used. Earned this month: €{earned.toFixed(2)}.</p>
      <details className="group">
        <summary><h3>Fixed costs <span className="muted">{f.costs.length || ""}</span></h3></summary>
        <p className="muted">Bills that come back, such as a subscription. The Town books each one as spent on its day. It pays nothing itself. Leave out the agents' model calls: those are booked already.</p>
        <ul>{f.costs.map((c) => (
          <li key={c.id} className="task">
            <span><strong>{c.name}</strong> {sym(c.currency)}{c.amount.toFixed(2)} every {c.every} <small className="muted">· {departments.find((d) => d.id === c.departmentId)?.name ?? "Whole town"} · next on {DAY.format(new Date(`${c.nextOn}T00:00:00Z`))}</small></span>
            {sure === c.id
              ? <span className="row"><button className="small danger" type="button" disabled={busy} onClick={() => void run(() => api.endFixedCost(c.id))}>Yes, stop booking it</button><button className="small" type="button" onClick={() => setSure(null)}>Keep it</button></span>
              : <button className="small" type="button" aria-label={`Stop: ${c.name}`} onClick={() => setSure(c.id)}>Stop</button>}
          </li>
        ))}</ul>
        <form className="money" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input aria-label="Fixed cost" placeholder="What for, for example hosting" maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input aria-label="Fixed amount" inputMode="decimal" placeholder="Amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          <select aria-label="Currency" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value as "EUR" | "USD" })}><option value="EUR">€</option><option value="USD">$</option></select>
          <select aria-label="Comes back" value={form.every} onChange={(e) => setForm({ ...form, every: e.target.value as "month" | "year" })}><option value="month">Every month</option><option value="year">Every year</option></select>
          <select aria-label="Paid for" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
            <option value="">Whole town</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <label>from <input type="date" aria-label="First day" required value={form.firstOn} onChange={(e) => setForm({ ...form, firstOn: e.target.value })} /></label>
          <button type="submit" disabled={busy || form.name.trim().length < 2}>Add</button>
        </form>
      </details>
    </div>
  );
}
