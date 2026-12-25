import { useEffect, useMemo, useState } from "react";
import { api, type AgentProfile, type AgentRight } from "../api";
import { useTown } from "../store";
import { describe } from "../town/sim";
import { useAct } from "./Panels";

const TIME = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const WEEK = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const usd = (n: number) => `$${n.toFixed(2)}`;

function useProfile(agentId: string) {
  const [p, setP] = useState<AgentProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => api.agentProfile(agentId).then(setP);
  useEffect(() => { load().catch(() => setFailed(true)); }, [agentId]); // eslint-disable-line react-hooks/exhaustive-deps
  return { p, load, waiting: <p className="muted">{failed ? "This could not be loaded." : "Loading…"}</p> };
}

const Stat = ({ value, label }: { value: string; label: string }) => <div className="stat"><span className="stat-value">{value}</span><span className="stat-label">{label}</span></div>;

/** How the agent's work goes, from the records. */
export function AgentResults({ agentId }: { agentId: string }) {
  const { p, waiting } = useProfile(agentId);
  const { agents, departments } = useTown();
  const names = useMemo(() => new Map<string, string>([...agents.map((a) => [a.id, a.display_name] as [string, string]), ...departments.map((d) => [d.id, d.name] as [string, string])]), [agents, departments]);
  if (!p) return waiting;
  const r = p.results;
  const busy = p.weeks.filter((w) => w.finished || w.back || w.costUsd);
  return (
    <>
      <h3>Last 30 days</h3>
      <div className="stats">
        {r.reviewsDone
          ? <><Stat value={String(r.reviewsDone)} label="reviews done" /><Stat value={String(r.reviewsBack)} label="sent back or rejected" /></>
          : <><Stat value={String(r.finished)} label="tasks finished" /><Stat value={r.reviewed ? `${r.back} of ${r.reviewed}` : "none yet"} label="reviewed tasks sent back" /></>}
        <Stat value={usd(r.costUsd)} label="model cost" />
        {r.finished ? <Stat value={usd(r.costUsd / r.finished)} label="per finished task" /> : null}
      </div>
      <h3>Week by week</h3>
      {busy.length ? (
        <table>
          <thead><tr><th>Week of</th><th>Finished</th><th>Sent back</th><th>Model cost</th></tr></thead>
          <tbody>{[...busy].reverse().map((w) => <tr key={w.week}><td>{WEEK.format(new Date(w.week))}</td><td>{w.finished}</td><td>{w.back}</td><td>{usd(w.costUsd)}</td></tr>)}</tbody>
        </table>
      ) : <p className="empty">Nothing in the last 8 weeks.</p>}
      <h3>What it did last</h3>
      {p.recent.length ? <ul className="plain">{p.recent.map((e) => <li key={e.seq_no} className={e.outcome === "succeeded" ? "" : "error"}><small className="muted">{TIME.format(new Date(e.occurred_at))}</small> {describe(e, names)}</li>)}</ul> : <p className="empty">Nothing yet.</p>}
    </>
  );
}

/** What the agent may do and spend. The Town checks these before every action. */
export function AgentRights({ agentId }: { agentId: string }) {
  const { p, load, waiting } = useProfile(agentId);
  const agent = useTown((s) => s.agents.find((a) => a.id === agentId));
  const open = useTown((s) => s.tasks.filter((t) => (t.assignees.includes(agentId) || t.lead_agent_id === agentId) && ["assigned", "in_progress", "review", "blocked"].includes(t.status)).length);
  const act = useAct();
  const [limit, setLimit] = useState<string | null>(null);
  if (!p) return waiting;
  const retired = agent?.status === "retired";
  const change = (fn: () => Promise<unknown>) => act(async () => { await fn(); await load(); setLimit(null); }, []);
  const text = limit ?? (p.limit ? String(p.limit.usd) : "");
  const n = Number(text);
  const valid = text.trim() !== "" && n >= 0 && n <= 1000 && n !== p.limit?.usd;
  const line = (r: AgentRight) => (
    <li key={`${r.capability}:${r.scopeType}:${r.scopeId}`} className="card">
      <header><strong className={r.grantId ? "" : "muted"}>{r.description}</strong></header>
      <p className="muted">{[r.scope ? `Only for ${r.scope}` : "", r.gate ? `asks you each time (${r.gate})` : ""].filter(Boolean).join(", ") || "Without asking"}</p>
      {retired ? null : r.grantId
        ? <div className="actions"><button aria-label={`Take away: ${r.description}`} onClick={() => void change(() => api.revokeGrant(r.grantId!))}>Take away</button></div>
        : <div className="actions"><button aria-label={`Give back: ${r.description}`} onClick={() => void change(() => api.grantAgain(agentId, r))}>Give back</button></div>}
    </li>
  );
  const has = p.rights.filter((r) => r.grantId), gone = p.rights.filter((r) => !r.grantId);
  return (
    <>
      <h3>What it may spend</h3>
      <form className="card fields" onSubmit={(e) => { e.preventDefault(); if (valid) void change(() => api.setAgentLimit(agentId, n)); }}>
        <p className="muted">{p.limit ? `It used ${usd(p.limit.spentUsd)} of its own ${usd(p.limit.usd)} this month. At the limit, its paid work waits until next month.` : "It has no limit of its own; it shares the Town's monthly budget with the others."}</p>
        {retired ? null : (
          <>
            <label>Its own limit, $ a month <input type="number" min={0} max={1000} step="any" value={text} onChange={(e) => setLimit(e.target.value)} /></label>
            <div className="actions">
              <button type="submit" disabled={!valid}>Save limit</button>
              {p.limit ? <button type="button" onClick={() => void change(() => api.setAgentLimit(agentId, null))}>Remove limit</button> : null}
            </div>
          </>
        )}
      </form>
      <h3>What it may do <span className="muted">{has.length}</span></h3>
      {has.length ? <ul className="plain">{has.map(line)}</ul> : <p className="empty">Nothing.</p>}
      {gone.length ? <><h3>Taken away <span className="muted">{gone.length}</span></h3><ul className="plain">{gone.map(line)}</ul></> : null}
      <p className="muted">Nobody can give an agent the right to trade or move money.</p>
      {agent && !retired ? (
        <>
          <h3>Retire</h3>
          <p className="muted">{open ? `It still has ${open} open ${open === 1 ? "task" : "tasks"}. Finish or cancel ${open === 1 ? "it" : "them"} first.` : "A retired agent never works again and loses all its rights. Its work, costs and history stay."}</p>
          <div className="actions"><button className="danger" disabled={open > 0} onClick={() => { if (confirm(`Retire ${agent.display_name} for good? This can't be undone.`)) void act(() => api.setAgentStatus(agentId, "retired"), ["agents"]); }}>Retire this agent</button></div>
        </>
      ) : null}
    </>
  );
}
