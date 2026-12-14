import { useMemo, useState, type ReactElement } from "react";
import { api, type Approval, type Task } from "../api";
import { useTown } from "../store";
import { MOOD_COLOR, MOOD_LABEL, agentViews, describe } from "../town/sim";

const ROLE: Record<string, string> = {
  chief_of_staff: "Chief of Staff", department_head: "Department head", project_lead: "Project lead", specialist: "Specialist", auditor: "Auditor",
};
const ACTION: Record<string, string> = { ready: "Mark ready", cancelled: "Cancel", rejected: "Reject", archived: "Archive", completed: "Complete" };
const STATUS_ORDER = ["proposed", "awaiting_approval", "ready", "assigned", "in_progress", "blocked", "review", "approved", "rejected", "completed", "cancelled"];

function useAct() {
  const setError = useTown((s) => s.setError);
  const refresh = useTown((s) => s.refresh);
  return async (fn: () => Promise<unknown>, after: Parameters<typeof refresh>[0]) => {
    try {
      await fn();
      await refresh(after);
    } catch (e) {
      setError((e as Error).message.replace(/_/g, " "));
    }
  };
}

export function ApprovalCard({ a }: { a: Approval }) {
  const act = useAct();
  const agents = useTown((s) => s.agents);
  const who = agents.find((x) => x.id === a.requested_by_agent_id)?.display_name ?? "An agent";
  const hours = Math.max(0, Math.round((new Date(a.expires_at).getTime() - Date.now()) / 3_600_000));
  return (
    <article className="card approval">
      <header><span className={`gate g-${a.gate}`}>{a.gate}</span> <strong>{a.exact_action_summary}</strong></header>
      <p>{who} asks to use <code>{a.capability}</code>. Risk: {a.risk}.{a.cost_estimate ? ` Est. cost: €${a.cost_estimate}.` : ""}</p>
      {a.reason ? <p className="muted">Why: {a.reason}</p> : null}
      {a.consequences ? <p className="muted">If approved: {a.consequences}</p> : null}
      <p className="muted">Single use. Expires in {hours} h.</p>
      <div className="row">
        <button className="ok" onClick={() => act(() => api.decide(a.id, "approve"), ["approvals", "tasks"])}>Approve</button>
        <button className="danger" onClick={() => act(() => api.decide(a.id, "reject"), ["approvals", "tasks"])}>Reject</button>
      </div>
    </article>
  );
}

function TaskRow({ t }: { t: Task }) {
  const act = useAct();
  const next: Record<string, string[]> = {
    proposed: ["ready", "cancelled"], awaiting_approval: ["ready", "rejected"], ready: ["cancelled"], assigned: ["ready", "cancelled"],
    in_progress: ["cancelled"], blocked: ["cancelled"], rejected: ["ready", "archived"], approved: ["completed"], completed: ["archived"], cancelled: ["archived"],
  };
  return (
    <li className="task">
      <span>{t.title}</span>
      {t.required_gates.length ? <small className="muted"> needs {t.required_gates.join(", ")}</small> : null}
      <span className="row">
        {(next[t.status] ?? []).map((to) => (
          <button key={to} className="small" onClick={() => act(() => api.moveTask(t.id, to), ["tasks"])}>{ACTION[to] ?? to}</button>
        ))}
      </span>
    </li>
  );
}

/** Details for whatever was clicked in the town. */
export function SidePanel() {
  const { selection, departments, agents, tasks, approvals, stop, killSwitches, select } = useTown();
  const act = useAct();
  const views = useMemo(() => agentViews(agents, tasks, stop), [agents, tasks, stop]);
  if (!selection) return null;
  let body: ReactElement | null = null;
  if (selection.kind === "hall") {
    body = (
      <>
        <h2>Townhall</h2>
        <p className="muted">The overview. The Chief of Staff works here, and requests that need you wait here.</p>
        <h3>Waiting for you ({approvals.length})</h3>
        {approvals.length ? approvals.map((a) => <ApprovalCard key={a.id} a={a} />) : <p>Nothing is waiting for you.</p>}
        <h3>Kill switches on ({killSwitches.length})</h3>
        <ul>{killSwitches.map((k) => <li key={k.id}>{k.scope_type}: {k.reason}</li>)}</ul>
      </>
    );
  } else if (selection.kind === "audit") {
    const inReview = tasks.filter((t) => t.status === "review");
    body = (
      <>
        <h2>Audit &amp; Review</h2>
        <p className="muted">Independent of every department. Nothing counts as done until a reviewer here, or you, accepts it.</p>
        <h3>In review ({inReview.length})</h3>
        <ul>{inReview.map((t) => <li key={t.id}>{t.title}</li>)}</ul>
        <h3>Auditors</h3>
        <ul>{views.filter((v) => v.role === "auditor").map((v) => <li key={v.id}>{v.name}</li>)}</ul>
      </>
    );
  } else if (selection.kind === "department") {
    const d = departments.find((x) => x.id === selection.id);
    const parent = d?.parent_id ? departments.find((x) => x.id === d.parent_id) : undefined;
    const subs = departments.filter((x) => x.parent_id === selection.id);
    const mine = views.filter((v) => v.departmentId === selection.id);
    const dt = tasks.filter((t) => t.department_id === selection.id && !["archived", "completed", "cancelled"].includes(t.status));
    body = (
      <>
        <h2>{d?.name}</h2>
        {parent ? <p className="muted">Part of the <button className="link" onClick={() => select({ kind: "department", id: parent.id })}>{parent.name}</button> village</p> : null}
        {d?.purpose ? <p className="muted">{d.purpose}</p> : null}
        {subs.length ? (
          <>
            <h3>Village houses ({subs.length})</h3>
            <ul>{subs.map((x) => <li key={x.id}><button className="link" onClick={() => select({ kind: "department", id: x.id })}>{x.name}</button></li>)}</ul>
          </>
        ) : null}
        <h3>Agents ({mine.length})</h3>
        <ul>{mine.map((v) => <li key={v.id}><button className="link" onClick={() => select({ kind: "agent", id: v.id })}><i className="dot" style={{ background: MOOD_COLOR[v.mood] }} />{v.name}</button> <small className="muted">{MOOD_LABEL[v.mood]}</small></li>)}</ul>
        <h3>Open tasks ({dt.length})</h3>
        <ul>{dt.map((t) => <li key={t.id}>{t.title} <small className="muted">{t.status.replace("_", " ")}</small></li>)}</ul>
      </>
    );
  } else {
    const a = agents.find((x) => x.id === selection.id);
    const v = views.find((x) => x.id === selection.id);
    if (a) {
      body = (
        <>
          <h2>{a.display_name}</h2>
          <p>{ROLE[a.role] ?? a.role} · {departments.find((d) => d.id === a.department_id)?.name}</p>
          {v ? <p><i className="dot" style={{ background: MOOD_COLOR[v.mood] }} /> {MOOD_LABEL[v.mood]}{v.taskTitle ? `: ${v.taskTitle}` : ""}</p> : <p>Retired</p>}
          {a.mission ? <p className="muted">{a.mission}</p> : null}
          <div className="row">
            {a.status !== "active" && a.status !== "retired" ? <button className="ok" onClick={() => act(() => api.setAgentStatus(a.id, "active"), ["agents"])}>Activate</button> : null}
            {a.status === "active" ? <button onClick={() => act(() => api.setAgentStatus(a.id, "paused"), ["agents"])}>Pause</button> : null}
          </div>
        </>
      );
    }
  }
  return (
    <aside className="panel" aria-label="Details">
      <button className="close" aria-label="Close" onClick={() => select(null)}>×</button>
      {body}
    </aside>
  );
}

/** The 2D console: everything the town shows, as plain lists. */
export function Console() {
  const { tasks, approvals, departments, agents, stop } = useTown();
  const views = useMemo(() => agentViews(agents, tasks, stop), [agents, tasks, stop]);
  const act = useAct();
  const [title, setTitle] = useState("");
  const [dept, setDept] = useState("");
  const byStatus = useMemo(() => STATUS_ORDER.map((s) => [s, tasks.filter((t) => t.status === s)] as const).filter(([, l]) => l.length), [tasks]);
  return (
    <main className="console">
      <section>
        <h2>Waiting for you ({approvals.length})</h2>
        {approvals.length ? approvals.map((a) => <ApprovalCard key={a.id} a={a} />) : <p className="muted">Nothing is waiting for you.</p>}
      </section>
      <section>
        <h2>Tasks</h2>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const d = dept || departments[0]?.id; if (title.trim() && d) void act(() => api.createTask(title.trim(), d), ["tasks"]).then(() => setTitle("")); }}>
          <input placeholder="Propose a task…" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="New task title" />
          <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
            {departments.map((d) => {
              const p = d.parent_id ? departments.find((x) => x.id === d.parent_id) : undefined;
              return <option key={d.id} value={d.id}>{p ? `${p.name} › ${d.name}` : d.name}</option>;
            })}
          </select>
          <button type="submit">Add</button>
        </form>
        {byStatus.map(([s, list]) => (
          <div key={s}>
            <h3>{s.replace("_", " ")} ({list.length})</h3>
            <ul>{list.map((t) => <TaskRow key={t.id} t={t} />)}</ul>
          </div>
        ))}
        {!tasks.length ? <p className="muted">No tasks yet.</p> : null}
      </section>
      <section>
        <h2>Agents ({views.length})</h2>
        <table>
          <thead><tr><th>Name</th><th>Role</th><th>Department</th><th>Now</th></tr></thead>
          <tbody>
            {views.map((v) => (
              <tr key={v.id}>
                <td>{v.name}</td><td>{ROLE[v.role] ?? v.role}</td><td>{departments.find((d) => d.id === v.departmentId)?.name}</td>
                <td><i className="dot" style={{ background: MOOD_COLOR[v.mood] }} />{MOOD_LABEL[v.mood]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!views.length ? <p className="muted">No agents yet. Phase 5 adds the first Research &amp; Strategy agents.</p> : null}
      </section>
    </main>
  );
}

export function Ticker() {
  const { events, agents, departments, live } = useTown();
  const names = useMemo(() => new Map<string, string>([...agents.map((a) => [a.id, a.display_name] as [string, string]), ...departments.map((d) => [d.id, d.name] as [string, string])]), [agents, departments]);
  const last = events.slice(-6).reverse();
  return (
    <footer className="ticker" aria-live="polite">
      <span className={live ? "live on" : "live"}>{live ? "LIVE" : "OFFLINE"}</span>
      {last.map((e) => <span key={e.seq_no} className={e.outcome !== "succeeded" ? "ev bad" : "ev"}>{describe(e, names)}</span>)}
    </footer>
  );
}
