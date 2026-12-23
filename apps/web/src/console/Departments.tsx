import { useEffect, useState } from "react";
import { api, type Department, type DraftedDepartment } from "../api";
import { useTown } from "../store";
import { useAct } from "./Panels";

const EMPTY = { name: "", purpose: "", parentId: "", metrics: "", rules: "", risks: "", agentName: "", hire: false };
/** One goal per line, as the Town keeps them. */
const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);

/** Goals, rules and risks: the same three boxes for a new and an existing department. */
function PlanFields({ v, set }: { v: { metrics: string; rules: string; risks: string }; set: (p: Partial<{ metrics: string; rules: string; risks: string }>) => void }) {
  return (
    <>
      <label>Goals, one per line <textarea rows={3} value={v.metrics} onChange={(e) => set({ metrics: e.target.value })} /></label>
      <label>Rules it follows <textarea rows={4} value={v.rules} onChange={(e) => set({ rules: e.target.value })} /></label>
      <label>What could go wrong <textarea rows={3} value={v.risks} onChange={(e) => set({ risks: e.target.value })} /></label>
    </>
  );
}

/** Add a department to the town, or bring a closed one back. */
export function DepartmentsPanel() {
  const departments = useTown((s) => s.departments);
  const select = useTown((s) => s.select);
  const act = useAct();
  const [form, setForm] = useState(EMPTY);
  const [wish, setWish] = useState("");
  const [busy, setBusy] = useState(false);
  const [drafted, setDrafted] = useState<DraftedDepartment | null>(null);
  const [closed, setClosed] = useState<Department[]>([]);
  const load = () => api.closedDepartments().then(setClosed);
  // Closing or reopening one changes the open list, so look again then.
  useEffect(() => { load().catch(() => undefined); }, [departments]);
  const draft = async () => {
    setBusy(true);
    await act(async () => {
      const r = await api.draftDepartment(wish.trim());
      const d = r.draft;
      setDrafted(r);
      setForm({ name: d.name, purpose: d.purpose, parentId: d.parentId ?? "", metrics: d.successMetrics.join("\n"), rules: d.operatingRules, risks: d.riskNotes, agentName: d.agentName, hire: false });
    }, []);
    setBusy(false);
  };
  const add = async () => {
    const { hire, agentName } = form;
    let id = "";
    await act(async () => {
      id = (await api.addDepartment({ name: form.name.trim(), purpose: form.purpose.trim(), parentId: form.parentId || null, successMetrics: lines(form.metrics), operatingRules: form.rules.trim(), riskNotes: form.risks.trim() })).id;
      setForm(EMPTY);
      setDrafted(null);
      setWish("");
      select({ kind: "department", id });
    }, ["departments"]);
    // On its own, so a failed hire still shows the department that was made.
    if (id && hire) await act(() => api.hireFor(id, agentName.trim() ? { name: agentName.trim() } : {}), ["agents", "departments"]);
  };
  return (
    <section className={drafted ? "departments wide" : "departments"} aria-label="Departments">
      <h2>Departments</h2>
      <p className="muted">Describe a department in a sentence and the free model on your PC drafts it for you, or fill it in yourself. It gets a building in the town. Its agent can research and write reports on its tasks. Click a department to change it.</p>
      <div className="row">{departments.map((d) => <button key={d.id} className="link" onClick={() => select({ kind: "department", id: d.id })}>{d.name}</button>)}</div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void draft(); }}>
        <input className="wide" aria-label="Describe a department" placeholder="I want a department that..." maxLength={1000} value={wish} onChange={(e) => setWish(e.target.value)} />
        <button type="submit" disabled={busy || wish.trim().length < 8}>{busy ? "Drafting, up to 2 minutes..." : "Draft it"}</button>
      </form>
      {drafted ? (
        <>
          <p>{drafted.note ?? "This is a draft. Nothing is made yet: change what you like, then add it."}</p>
          {drafted.overlaps ? <p className="muted">It may overlap with {drafted.overlaps.name}. Check if that department can do this already.</p> : null}
        </>
      ) : null}
      <form className={drafted ? "card fields" : undefined} onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <div className="row">
          <input aria-label="Department name" placeholder="New department" maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select aria-label="Where it stands" value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
            <option value="">Its own building in town</option>
            {departments.filter((d) => !d.parent_id).map((d) => <option key={d.id} value={d.id}>A house in the {d.name} village</option>)}
          </select>
          {drafted ? null : <input aria-label="What it is for" placeholder="What is it for?" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} />}
          {drafted ? null : <button type="submit" disabled={form.name.trim().length < 3}>Add department</button>}
        </div>
        {drafted ? (
          <>
            <label>What it is for <textarea rows={3} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} /></label>
            <PlanFields v={form} set={(p) => setForm({ ...form, ...p })} />
            <label>Agent name <input value={form.agentName} maxLength={100} onChange={(e) => setForm({ ...form, agentName: e.target.value })} /></label>
            <label className="check"><input type="checkbox" checked={form.hire} onChange={(e) => setForm({ ...form, hire: e.target.checked })} /> Hire its agent now. The Townhall then starts giving it work, within the same monthly budget as everyone.</label>
            <div className="row">
              <button type="submit" className="ok" disabled={form.name.trim().length < 3}>Add department</button>
              <button type="button" onClick={() => { setDrafted(null); setForm(EMPTY); }}>Throw the draft away</button>
            </div>
          </>
        ) : null}
      </form>
      {closed.length ? (
        <>
          <h3>Closed</h3>
          <ul className="plain">{closed.map((d) => <li key={d.id}>{d.name} <button onClick={() => act(() => api.reopenDepartment(d.id), ["departments"])}>Reopen</button></li>)}</ul>
        </>
      ) : null}
    </section>
  );
}

/** The Settings tab of one department: its name and purpose, its agent, and closing it. */
export function DepartmentSettings({ d }: { d: Department }) {
  const agents = useTown((s) => s.agents);
  const select = useTown((s) => s.select);
  const act = useAct();
  const [name, setName] = useState(d.name);
  const [purpose, setPurpose] = useState(d.purpose ?? "");
  const was = { metrics: (d.success_metrics ?? []).join("\n"), rules: d.operating_rules ?? "", risks: d.risk_notes ?? "" };
  const [plan, setPlan] = useState(was);
  const same = name.trim() === d.name && purpose.trim() === (d.purpose ?? "") && plan.metrics === was.metrics && plan.rules === was.rules && plan.risks === was.risks;
  const [hire, setHire] = useState("");
  const worker = agents.find((a) => a.department_id === d.id && a.role === "specialist" && a.status !== "retired");
  return (
    <>
      <form className="card fields" onSubmit={(e) => { e.preventDefault(); void act(() => api.editDepartment(d.id, { name: name.trim(), purpose: purpose.trim(), ...(d.built_in ? {} : { successMetrics: lines(plan.metrics), operatingRules: plan.rules.trim(), riskNotes: plan.risks.trim() }) }), ["departments"]); }}>
        <label>Name <input value={name} disabled={d.built_in} onChange={(e) => setName(e.target.value)} /></label>
        <label>What it is for <textarea value={purpose} onChange={(e) => setPurpose(e.target.value)} /></label>
        {d.built_in ? <p className="muted">Built in: the Town's code works for this department by its name, so the name stays.</p> : <PlanFields v={plan} set={(p) => setPlan({ ...plan, ...p })} />}
        <button type="submit" disabled={name.trim().length < 3 || same}>Save</button>
      </form>
      {!d.built_in ? (
        <>
          <h3>Its agent</h3>
          {worker ? (
            <p><button className="link" onClick={() => select({ kind: "agent", id: worker.id })}>{worker.display_name}</button> <span className="muted">does this department's tasks{worker.status === "paused" ? ", but is paused now" : ""}.</span></p>
          ) : (
            <form className="card fields" onSubmit={(e) => { e.preventDefault(); void act(() => api.hireFor(d.id, hire.trim() ? { name: hire.trim() } : {}), ["agents", "departments"]); }}>
              <p className="muted">It looks things up on the web and writes short, cited reports, checked by the Auditor. It can't spend money, publish or send anything. The Townhall also starts giving it work, within the same daily limit and monthly budget as everyone.</p>
              <label>Agent name (optional) <input value={hire} onChange={(e) => setHire(e.target.value)} /></label>
              <button type="submit" className="ok">Hire</button>
            </form>
          )}
          <h3>Close it</h3>
          <p className="muted">It leaves the map, gets no new work and its agent is paused. Nothing is deleted, and you can reopen it in the console.</p>
          <button className="danger" onClick={() => { const reason = prompt(`Close ${d.name}? Why?`); if (reason) void act(async () => { await api.closeDepartment(d.id, reason); select(null); }, ["departments", "agents", "townhall"]); }}>Close department</button>
        </>
      ) : null}
    </>
  );
}
