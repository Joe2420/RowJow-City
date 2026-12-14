import { useEffect, useState } from "react";
import { api, type AutopilotStatus, type WaitingProposal } from "../api";
import { useTown } from "../store";

/**
 * The Townhall autopilot (joe, 14 Dec 2026): the Townhall approves finished
 * work and safe follow-ups by itself; only what really needs joe is listed
 * here. Gated work, anything the Auditor disagreed with, and decisions wait.
 */
export function AutopilotBox() {
  const meetings = useTown((s) => s.meetings);
  const refresh = useTown((s) => s.refresh);
  const setError = useTown((s) => s.setError);
  const [st, setSt] = useState<AutopilotStatus | null>(null);
  const [waiting, setWaiting] = useState<WaitingProposal[]>([]);
  const [busy, setBusy] = useState(false);
  const stamp = meetings.map((m) => `${m.id}:${m.status}:${m.pending}`).join(",");

  const load = async () => {
    const [a, w] = await Promise.all([api.autopilot().catch(() => null), api.waiting().catch(() => [] as WaitingProposal[])]);
    setSt(a && typeof a.autopilot === "boolean" ? a : null);
    setWaiting(Array.isArray(w) ? w : []);
  };
  useEffect(() => { void load(); }, [stamp]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await refresh(["townhall", "tasks"]); await load(); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
  };
  if (!st) return null;
  return (
    <div className="autopilot">
      <div className="row">
        <label><input type="checkbox" checked={st.autopilot} disabled={busy} onChange={(e) => act(() => api.setAutopilot({ autopilot: e.target.checked }))} /> Townhall decides by itself</label>
        <label><input type="checkbox" checked={st.idleWork} disabled={busy || !st.autopilot} onChange={(e) => act(() => api.setAutopilot({ idleWork: e.target.checked }))} /> Give idle departments work</label>
        <label>Up to <input type="number" min={0} max={20} value={st.maxAutoTasksPerDay} disabled={busy} aria-label="Automatic tasks per day"
          onChange={(e) => act(() => api.setAutopilot({ maxAutoTasksPerDay: Math.max(0, Math.min(20, Number(e.target.value) || 0)) }))} /> new tasks a day</label>
      </div>
      <p className="muted">
        {st.autopilot ? `Today: ${st.autoTasksToday} of ${st.maxAutoTasksPerDay} automatic tasks. ` : "Off: every decision waits for you. "}
        {st.pace.cap !== null ? `Model spend $${st.pace.spent.toFixed(2)} of $${st.pace.allowedByToday.toFixed(2)} allowed by today${st.pace.ok ? "." : ", so new work is paused until the month catches up."}` : ""}
      </p>
      <h3>Waiting for you ({waiting.length})</h3>
      {waiting.length ? (
        <ul className="waiting">
          {waiting.map((w) => (
            <li key={w.id} className="card">
              <strong>{w.title}</strong> <small className="muted">· {w.department_name}</small>
              {w.waiting_reason ? <p className="muted">Why you: {w.waiting_reason}.</p> : null}
              {w.purpose ? <p>{w.purpose}</p> : null}
              <div className="row">
                <button className="small ok" disabled={busy} onClick={() => act(() => api.decideProposal(w.meeting_id, w.id, "approved"))}>Approve</button>
                <button className="small danger" disabled={busy} onClick={() => act(() => api.decideProposal(w.meeting_id, w.id, "rejected"))}>Reject</button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="muted">Nothing needs you. The Townhall is handling the rest.</p>}
    </div>
  );
}
