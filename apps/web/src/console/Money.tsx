import { useEffect, useState } from "react";
import { api, type Project, type DepartmentPnl, type MoneyEntryInput, type PnlReport } from "../api";
import { useTown } from "../store";
import { FixedCosts } from "./FixedCosts";

/**
 * Income stage E1: profit and loss per department this month, and a form to
 * book money by hand until the read-only importers arrive (E2). Only actual
 * amounts count in net; forecasts are shown apart and never mixed in.
 */

/** "+€12.50" / "−€3.20" / "€0.00" for an earnings sign. */
export function signText(net: number): string {
  const abs = Math.abs(net).toFixed(2);
  return net >= 0.005 ? `+€${abs}` : net <= -0.005 ? `−€${abs}` : "€0.00";
}

const fmt = (n: number) => (Math.abs(n) < 0.005 ? "–" : `${n < 0 ? "−" : ""}€${Math.abs(n).toFixed(2)}`);
const cls = (n: number) => (n >= 0.005 ? "num pos" : n <= -0.005 ? "num neg" : "num");

const KINDS: { value: MoneyEntryInput["kind"]; label: string }[] = [
  { value: "revenue", label: "Income" },
  { value: "cost", label: "Cost" },
  { value: "owner_transfer", label: "Money I put in" },
  { value: "avoided_cost", label: "Saving found" },
];

function order(rows: DepartmentPnl[]): DepartmentPnl[] {
  const top = rows.filter((r) => !r.parentId && r.departmentId);
  const out: DepartmentPnl[] = [];
  for (const t of top) out.push(t, ...rows.filter((r) => r.parentId === t.departmentId));
  out.push(...rows.filter((r) => !r.departmentId));
  return out;
}

export function MoneyPanel() {
  const current = useTown((s) => s.pnl);
  // An earlier month, when the owner looks back; null is the month that runs now.
  const [past, setPast] = useState<PnlReport | null>(null);
  const pnl = past ?? current;
  const departments = useTown((s) => s.departments);
  const refresh = useTown((s) => s.refresh);
  const setError = useTown((s) => s.setError);
  const [form, setForm] = useState({ departmentId: "", projectId: "", kind: "revenue" as MoneyEntryInput["kind"], status: "actual" as MoneyEntryInput["status"], amount: "", source: "", externalRef: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  // Money can only belong to a project that was approved.
  useEffect(() => { api.projects().then((ps) => setProjects(ps.filter((p) => p.status !== "proposed")), () => undefined); }, []);
  if (!pnl) return null;
  const month = new Date(pnl.from).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const rows = order(pnl.departments);
  const go = async (by: number) => {
    const d = new Date(pnl.from);
    const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + by, 1)).toISOString().slice(0, 7);
    if (to >= (current?.from ?? "").slice(0, 7)) return setPast(null);
    try { setPast(await api.pnl(to)); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); }
  };

  const submit = async () => {
    const amount = Number(form.amount);
    if (!(amount > 0)) return setError("Enter an amount above zero.");
    if (form.status === "actual" && !form.source.trim()) return setError("An actual amount needs a source, for example \"Stripe payout po_123\".");
    setBusy(true);
    try {
      await api.recordMoney({
        // A project's money goes to its own department.
        ...(form.projectId ? { projectId: form.projectId, departmentId: null } : { departmentId: form.departmentId || null }),
        kind: form.kind, status: form.status, amount, currency: "EUR",
        ...(form.source.trim() ? { source: form.source.trim() } : {}),
        ...(form.externalRef.trim() ? { externalRef: form.externalRef.trim() } : {}),
        note: form.note,
      });
      setForm({ ...form, amount: "", source: "", externalRef: "", note: "" });
      setPast(null);
      await refresh(["money"]);
    } catch (e) {
      setError((e as Error).message.replace(/_/g, " "));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pnl">
      <h2>Money by department, {month}</h2>
      <div className="row">
        <button className="small" type="button" onClick={() => void go(-1)}>Month before</button>
        {past ? <><button className="small" type="button" onClick={() => void go(1)}>Month after</button><button className="small" type="button" onClick={() => setPast(null)}>This month</button></> : null}
      </div>
      <p className="muted">Actual money only, in euros. Model costs are included automatically. Forecasts are listed apart and never counted.</p>
      <table>
        <thead><tr><th>Department</th><th className="num">Earned</th><th className="num">Spent</th><th className="num">Internal</th><th className="num">Net</th><th className="num">Forecast</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const f = r.departmentId && !r.parentId ? r.total : r.own;
            return (
              <tr key={r.departmentId ?? "town"} className={r.parentId ? "sub" : ""}>
                <td><i className={`dot town-money ${r.sign}`} title="Last 30 days" />{r.name}</td>
                <td className="num">{fmt(f.revenue)}</td>
                <td className="num">{fmt(f.costs)}</td>
                <td className={cls(f.internalIn - f.internalOut)}>{fmt(f.internalIn - f.internalOut)}</td>
                <td className={cls(f.net)}><strong>{fmt(f.net)}</strong></td>
                <td className="num muted">{f.forecastRevenue || f.forecastCosts ? `+${fmt(f.forecastRevenue)} / −${fmt(f.forecastCosts)}` : "–"}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr><th>Town</th><th className="num">{fmt(pnl.town.revenue)}</th><th className="num">{fmt(pnl.town.costs)}</th><th className="num">–</th><th className={cls(pnl.town.net)}>{fmt(pnl.town.net)}</th><th /></tr>
        </tfoot>
      </table>
      {pnl.town.ownerTransfers || pnl.town.avoidedCost ? (
        <p className="muted">Not income: money you put in {fmt(pnl.town.ownerTransfers)}, savings found {fmt(pnl.town.avoidedCost)}.</p>
      ) : null}
      {pnl.paper && pnl.paper.trades ? (
        <p className="muted">Bot paper results (demo, not income): {pnl.paper.trades} trades, {pnl.paper.winRate.toFixed(0)}% won, {pnl.paper.pnl >= 0 ? "+" : ""}{pnl.paper.pnl.toFixed(2)} in each account's currency.</p>
      ) : null}
      <FixedCosts earned={current?.town.revenue ?? 0} onChange={() => { setPast(null); void refresh(["money"]); }} />
      <h3>Book an amount</h3>
      <form className="money" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <select aria-label="Money department" disabled={!!form.projectId} value={form.projectId ? projects.find((p) => p.id === form.projectId)?.department_id ?? "" : form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
          <option value="">Whole town</option>
          {departments.map((d) => {
            const p = d.parent_id ? departments.find((x) => x.id === d.parent_id) : undefined;
            return <option key={d.id} value={d.id}>{p ? `${p.name} › ${d.name}` : d.name}</option>;
          })}
        </select>
        {projects.length ? (
          <select aria-label="Money project" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
            <option value="">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        ) : null}
        <select aria-label="Money kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as MoneyEntryInput["kind"] })}>
          {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <select aria-label="Money status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as MoneyEntryInput["status"] })}>
          <option value="actual">Actual</option>
          <option value="pending">Pending</option>
          <option value="forecast">Forecast</option>
        </select>
        <input aria-label="Amount in euros" inputMode="decimal" placeholder="€ amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        <input aria-label="Source" placeholder="Source (payout, invoice)" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} />
        <input aria-label="Reference" placeholder="Reference id (optional)" value={form.externalRef} onChange={(e) => setForm({ ...form, externalRef: e.target.value })} />
        <button type="submit" disabled={busy}>Book</button>
      </form>
      <p className="muted"><small>Entries can never be edited or deleted; a mistake is fixed with a reversal. A reference id can only be booked once.</small></p>
    </section>
  );
}
