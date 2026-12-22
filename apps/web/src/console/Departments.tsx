import { useEffect, useState } from "react";
import { api, type Department } from "../api";
import { useTown } from "../store";
import { useAct } from "./Panels";

/** Add a department to the town, or bring a closed one back. */
export function DepartmentsPanel() {
  const departments = useTown((s) => s.departments);
  const select = useTown((s) => s.select);
  const act = useAct();
  const [form, setForm] = useState({ name: "", purpose: "", parentId: "" });
  const [closed, setClosed] = useState<Department[]>([]);
  const load = () => api.closedDepartments().then(setClosed);
  // Closing or reopening one changes the open list, so look again then.
  useEffect(() => { load().catch(() => undefined); }, [departments]);
  return (
    <section className="departments" aria-label="Departments">
      <h2>Departments</h2>
      <p className="muted">Add a department of your own. It gets a building in the town. Then hire an agent for it, so it can research and write reports on its tasks. Click a department to change it.</p>
      <div className="row">{departments.map((d) => <button key={d.id} className="link" onClick={() => select({ kind: "department", id: d.id })}>{d.name}</button>)}</div>
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        void act(async () => {
          const d = await api.addDepartment({ name: form.name.trim(), purpose: form.purpose.trim(), parentId: form.parentId || null });
          setForm({ name: "", purpose: "", parentId: "" });
          select({ kind: "department", id: d.id });
        }, ["departments"]);
      }}>
        <input aria-label="Department name" placeholder="New department" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input aria-label="What it is for" placeholder="What is it for?" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} />
        <select aria-label="Where it stands" value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
          <option value="">Its own building in town</option>
          {departments.filter((d) => !d.parent_id).map((d) => <option key={d.id} value={d.id}>A house in the {d.name} village</option>)}
        </select>
        <button type="submit" disabled={form.name.trim().length < 3}>Add department</button>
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
  const [hire, setHire] = useState("");
  const worker = agents.find((a) => a.department_id === d.id && a.role === "specialist" && a.status !== "retired");
  return (
    <>
      <form className="card fields" onSubmit={(e) => { e.preventDefault(); void act(() => api.editDepartment(d.id, { name: name.trim(), purpose: purpose.trim() }), ["departments"]); }}>
        <label>Name <input value={name} disabled={d.built_in} onChange={(e) => setName(e.target.value)} /></label>
        <label>What it is for <textarea value={purpose} onChange={(e) => setPurpose(e.target.value)} /></label>
        {d.built_in ? <p className="muted">Built in: the Town's code works for this department by its name, so the name stays.</p> : null}
        <button type="submit" disabled={name.trim().length < 3 || (name.trim() === d.name && purpose.trim() === (d.purpose ?? ""))}>Save</button>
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
