import { useEffect, useState } from "react";
import { api, type InstructionScore, type InstructionsView } from "../api";
import { useAct } from "./Panels";

const scoreText = (s: InstructionScore) => (s.tasks
  ? `${s.back} of ${s.tasks} ${s.tasks === 1 ? "task" : "tasks"} sent back${s.costUsd === null ? "" : `, about $${s.costUsd.toFixed(2)} each`}.`
  : "No reviewed task yet.");

/** The owner's own instructions for one agent: write a new version, compare, go back. */
export function Instructions({ agentId }: { agentId: string }) {
  const [view, setView] = useState<InstructionsView | null>(null);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  const act = useAct();
  const load = async () => {
    const v = await api.instructions(agentId);
    setView(v);
    setText(v.versions.find((x) => x.id === v.currentId)?.text ?? "");
  };
  useEffect(() => { load().catch(() => setFailed(true)); }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view) return <p className="muted">{failed ? "The instructions could not be loaded." : "Loading…"}</p>;
  if (!view.usesModel) return <p className="muted">This agent picks its trades by the Lab's fixed rules, without a model, so there is nothing to instruct.</p>;
  const current = view.versions.find((x) => x.id === view.currentId);
  const change = (fn: () => Promise<unknown>) => act(async () => { await fn(); await load(); }, []);
  const reviewed = view.without.tasks > 0 || view.versions.some((v) => v.tasks > 0);
  return (
    <>
      <p className="muted">How you want this agent to work, on top of its built-in instructions. It counts from the agent's next step. It can't give the agent more rights or budget.</p>
      <form className="card fields" onSubmit={(e) => { e.preventDefault(); void change(() => api.saveInstructions(agentId, text.trim())); }}>
        <label>Your instructions <textarea rows={6} maxLength={2000} value={text} placeholder="For example: Keep reports under one page and start with your recommendation." onChange={(e) => setText(e.target.value)} /></label>
        <div className="actions">
          <button type="submit" disabled={!text.trim() || text.trim() === current?.text}>Save as a new version</button>
          {current ? <button type="button" onClick={() => void change(() => api.switchInstructions(agentId, null))}>Work without instructions</button> : null}
        </div>
      </form>
      {view.versions.length ? (
        <>
          <h3>Versions</h3>
          <ul className="plain">
            {view.versions.map((v) => (
              <li key={v.id} className="card">
                <header><strong>Version {v.no}</strong> {v.id === view.currentId ? <span className="pill ok">In use</span> : null} <small className="muted">{new Date(v.createdAt).toLocaleDateString()}</small></header>
                <p style={{ whiteSpace: "pre-wrap" }}>{v.text}</p>
                {reviewed ? <p className="muted">{scoreText(v)}</p> : null}
                {v.id === view.currentId ? null : <div className="actions"><button onClick={() => void change(() => api.switchInstructions(agentId, v.id))}>Use version {v.no}</button></div>}
              </li>
            ))}
            {view.without.tasks ? <li className="card"><header><strong>Without instructions</strong> {current ? null : <span className="pill ok">In use</span>}</header><p className="muted">{scoreText(view.without)}</p></li> : null}
          </ul>
          {reviewed ? <p className="muted">A task counts for the version its first report was written with. A few tasks can be luck; the bell tells you when another version was clearly better.</p> : null}
        </>
      ) : null}
    </>
  );
}
