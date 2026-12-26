import { useEffect, useState } from "react";
import { api, type AgentMemory, type AgentMemoryView } from "../api";
import { useTown } from "../store";
import { Lessons } from "./Lessons";
import { useAct } from "./Panels";

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const FROM: Record<AgentMemory["source"], string> = { auditor: "From the Auditor", owner: "Your words", townhall: "From the Townhall" };

/** An agent's own memory: what worked, what went wrong, and the rules it is testing. It looks here before each task. */
export function Memory({ agentId, rules }: { agentId: string; rules: boolean }) {
  const [v, setV] = useState<AgentMemoryView | null>(null);
  const [failed, setFailed] = useState(false);
  const select = useTown((s) => s.select);
  const act = useAct();
  const load = () => api.agentMemory(agentId).then(setV);
  useEffect(() => { load().catch(() => setFailed(true)); }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return <p className="muted">{failed ? "The memory could not be loaded." : "Loading…"}</p>;

  const card = (m: AgentMemory) => (
    <li key={m.id} className="card">
      <header><strong>{m.text}</strong> <span className={`pill ${m.source === "owner" ? "info" : ""}`}>{FROM[m.source]}</span></header>
      <p><small className="muted">
        {DAY.format(new Date(m.createdAt))}
        {m.taskId ? <> · from <button className="link" onClick={() => select({ kind: "task", id: m.taskId! })}>{m.taskTitle}</button></> : null}
        {m.used ? ` · used for ${m.used} task${m.used === 1 ? "" : "s"}` : ""}{m.reviewed ? `, ${m.back} of ${m.reviewed} reviewed came back` : ""}
      </small></p>
      {m.removedWhy ? <p>{m.removedWhy}</p> : null}
      <div className="actions">
        <button aria-label={`${m.removedWhy ? "Bring back" : "Forget"}: ${m.text}`} onClick={() => act(async () => { await api.forgetMemory(m.id, !m.removedWhy); await load(); }, [])}>{m.removedWhy ? "Bring back" : "Forget"}</button>
      </div>
    </li>
  );
  const list = (title: string, rows: AgentMemory[], empty: string) => (
    <><h3>{title} <span className="muted">{rows.length}</span></h3>{rows.length ? <ul className="plain">{rows.map(card)}</ul> : <p className="muted">{empty}</p>}</>
  );
  const live = v.memories.filter((m) => !m.removedWhy);
  const gone = v.memories.filter((m) => m.removedWhy);
  return (
    <>
      <p className="muted">This agent looks here before it starts a task and takes what fits with it.{v.checks ? ` It has done that for ${v.checks} task${v.checks === 1 ? "" : "s"}.` : ""} What doesn't help is dropped.</p>
      {list("What worked", live.filter((m) => m.kind === "works"), "Nothing yet. It grows when work is accepted.")}
      {list("What went wrong", live.filter((m) => m.kind === "avoid"), "Nothing yet. When you send work back, your words are kept here.")}
      {rules ? <><h3>Rules being tested</h3><Lessons agentId={agentId} /></> : null}
      {gone.length ? <details><summary>Forgotten ({gone.length})</summary><ul className="plain">{gone.map(card)}</ul></details> : null}
    </>
  );
}
