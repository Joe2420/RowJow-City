import { useEffect, useState } from "react";
import { api, type AutopilotStatus, type WaitingProposal } from "../api";
import { useTown } from "../store";

/**
 * The Townhall autopilot (joe, 14 Dec 2026): the Townhall approves finished
 * work and safe follow-ups by itself; only what really needs joe is listed
 * here. Gated work, anything the Auditor disagreed with, and decisions wait.
 */
/** Proposals that only wait for room (daily limit, budget pace, stuck work first): the Townhall starts them by itself later. */
const QUEUED_REASONS = ["the daily limit for automatic tasks is reached", "the month's model budget is ahead of pace"];
export const startsByItself = (reason: string) => QUEUED_REASONS.includes(reason) || /^the department has \d+ blocked tasks/.test(reason);

function ProposalCard({ w, busy, act, queued }: { w: WaitingProposal; busy: boolean; act: (fn: () => Promise<unknown>) => void; queued: boolean }) {
  return (
    <li className="card">
      <strong>{w.title}</strong> <small className="muted">· {w.department_name}</small>
      {w.waiting_reason ? <p className="muted">{queued ? `Starts by itself once there is room: ${w.waiting_reason}.` : `Why you: ${w.waiting_reason}.`}</p> : null}
      {w.purpose ? <p>{w.purpose}</p> : null}
      <div className="row">
        <button className="small ok" disabled={busy} onClick={() => act(() => api.decideProposal(w.meeting_id, w.id, "approved"))}>{queued ? "Start now" : "Approve"}</button>
        <button className="small danger" disabled={busy} onClick={() => act(() => api.decideProposal(w.meeting_id, w.id, "rejected"))}>Reject</button>
      </div>
    </li>
  );
}

/** The three choices about how much the Town does by itself; also on the settings page. */
export function AutopilotSwitches({ st, busy, act }: { st: AutopilotStatus; busy: boolean; act: (fn: () => Promise<unknown>) => void }) {
  return (
    <div className="row">
      <label><input type="checkbox" checked={st.autopilot} disabled={busy} onChange={(e) => act(() => api.setAutopilot({ autopilot: e.target.checked }))} /> Townhall decides by itself</label>
      <label><input type="checkbox" checked={st.idleWork} disabled={busy || !st.autopilot} onChange={(e) => act(() => api.setAutopilot({ idleWork: e.target.checked }))} /> Give idle departments work</label>
      <label>Up to <input type="number" min={0} max={20} value={st.maxAutoTasksPerDay} disabled={busy} aria-label="Automatic tasks per day"
        onChange={(e) => act(() => api.setAutopilot({ maxAutoTasksPerDay: Math.max(0, Math.min(20, Number(e.target.value) || 0)) }))} /> new tasks a day</label>
    </div>
  );
}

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
  const queued = waiting.filter((w) => startsByItself(w.waiting_reason));
  const forYou = waiting.filter((w) => !startsByItself(w.waiting_reason));
  return (
    <div className="autopilot">
      <AutopilotSwitches st={st} busy={busy} act={act} />
      <p className="muted">
        {st.autopilot ? `Today: ${st.autoTasksToday} of ${st.maxAutoTasksPerDay} automatic tasks. ` : "Off: every decision waits for you. "}
        {st.pace.cap !== null ? `Model spend $${st.pace.spent.toFixed(2)} of $${st.pace.allowedByToday.toFixed(2)} allowed by today${st.pace.ok ? "." : ", so new work is paused until the month catches up. Finished reports still get their Townhall; its new tasks wait."}` : ""}
      </p>
      {st.nextTownhall ? <p><strong>Next Townhall:</strong> {st.nextTownhall.why}</p> : null}
      <h3>Waiting for you ({forYou.length})</h3>
      {!st.pace.ok && st.pace.cap !== null ? <p className="muted">Anything you approve or start here begins right away, even though spending is ahead of pace. ${Math.max(0, st.pace.cap - st.pace.spent).toFixed(2)} is left under the monthly cap.</p> : null}
      {forYou.length ? (
        <ul className="waiting">{forYou.map((w) => <ProposalCard key={w.id} w={w} busy={busy} act={act} queued={false} />)}</ul>
      ) : <p className="muted">Nothing needs you. The Townhall is handling the rest.</p>}
      {queued.length ? (
        <>
          <h3>Next up, starts by itself ({queued.length})</h3>
          <ul className="waiting">{queued.map((w) => <ProposalCard key={w.id} w={w} busy={busy} act={act} queued />)}</ul>
        </>
      ) : null}
    </div>
  );
}
