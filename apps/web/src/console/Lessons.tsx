import { useEffect, useState } from "react";
import { api, type Lesson } from "../api";
import { useTown } from "../store";
import { useAct } from "./Panels";

const STATE: Record<Lesson["status"], { word: string; tone: string }> = {
  testing: { word: "Being tested", tone: "info" },
  kept: { word: "In use", tone: "ok" },
  waiting: { word: "Waiting for its test", tone: "" },
  off: { word: "Switched off", tone: "dim" },
  dropped: { word: "Dropped", tone: "dim" },
};

/** What an agent learned from work that was sent back, with the owner's switch for each lesson. */
export function Lessons({ agentId }: { agentId: string }) {
  const [rows, setRows] = useState<Lesson[] | null>(null);
  const select = useTown((s) => s.select);
  const act = useAct();
  const load = () => api.lessons(agentId).then(setRows);
  useEffect(() => { load().catch(() => setRows([])); }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows) return <p className="muted">Loading…</p>;
  return (
    <>
      <p className="muted">When work is sent back, the Auditor writes one short rule for next time. It is tried on this agent's next 5 tasks and stays only if less work comes back.</p>
      {rows.length ? (
        <ul className="plain">
          {rows.map((l) => {
            const on = l.status === "kept" || l.status === "testing" || l.status === "waiting";
            const source = l.source_task_id;
            return (
              <li key={l.id} className="card">
                <header><strong>{l.text}</strong> <span className={`pill ${STATE[l.status].tone}`}>{STATE[l.status].word}</span></header>
                {l.status === "testing" ? <p>{l.tried} of 5 tasks reviewed so far. Before: {l.before_back} of {l.before_tasks} sent back.</p> : l.result ? <p>{l.result}</p> : null}
                {source ? <p><small className="muted">From <button className="link" onClick={() => select({ kind: "task", id: source })}>{l.source_title}</button></small></p> : null}
                <div className="actions">
                  <button aria-label={`Switch ${on ? "off" : "on"}: ${l.text}`} onClick={() => act(async () => { await api.switchLesson(l.id, !on); await load(); }, [])}>{on ? "Switch off" : "Switch on"}</button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="muted">No lessons yet.</p>}
    </>
  );
}
