import { useEffect, useState } from "react";
import { api, type MeetingDetail, type Proposal } from "../api";
import { useTown } from "../store";
import { ReportBody } from "./Panels";
import { AutopilotBox } from "./Autopilot";

const STATUS: Record<string, string> = {
  preparing: "The Chief of Staff is reading the reports and writing proposals.",
  auditing: "The Auditor is checking the proposals and may record dissent.",
  open: "Ready for your decisions.",
  closed: "Closed.",
  cancelled: "Cancelled.",
};
const ITEM_KIND: Record<string, string> = { review: "Look back", finance: "Money", department_report: "Department", report: "Approved report" };
const MEASURE: Record<string, string> = {
  finished: "more results finished", sentBack: "fewer results sent back", rejected: "fewer results rejected",
  blockedNow: "fewer tasks blocked", costPerFinishedUsd: "lower cost per result",
};
const GATE: Record<string, string> = { G1: "spending", G2: "outside contact", G3: "accounts", G4: "production", G5: "sensitive data", G7: "agents" };

/**
 * Phase 6: the Townhall. You call a meeting; the agenda is built from real
 * records; the Chief of Staff routes approved reports to departments as
 * proposals; the Auditor agrees or dissents; you decide. An approved proposal
 * becomes a task in that department.
 */
export function TownhallSection() {
  const meetings = useTown((s) => s.meetings);
  const refresh = useTown((s) => s.refresh);
  const setError = useTown((s) => s.setError);
  const select = useTown((s) => s.select);
  const live = meetings.find((m) => ["preparing", "auditing", "open"].includes(m.status));
  const past = meetings.filter((m) => m.status === "closed");
  const [openId, setOpenId] = useState<string | null>(null);
  const id = openId ?? live?.id ?? null;
  const stamp = meetings.find((m) => m.id === id);
  const [d, setD] = useState<MeetingDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    let on = true;
    if (!id) { setD(null); return; }
    api.meeting(id).then((x) => { if (on) setD(x); }, (e: Error) => setError(e.message));
    return () => { on = false; };
  }, [id, stamp?.status, stamp?.pending, stamp?.proposals, stamp?.waiting_since, setError]);

  // While the agents are busy with it, look again now and then: an answer that comes in changes nothing in the list.
  const busyId = stamp && ["preparing", "auditing"].includes(stamp.status) ? stamp.id : null;
  useEffect(() => {
    if (!busyId) return;
    const t = setInterval(() => void refresh(["townhall"]), 30_000);
    return () => clearInterval(t);
  }, [busyId, refresh]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await refresh(["townhall", "tasks"]);
      if (id) setD(await api.meeting(id));
    } catch (e) {
      setError((e as Error).message.replace(/_/g, " "));
    } finally {
      setBusy(false);
    }
  };

  const m = d?.meeting;
  const pending = d?.proposals.filter((p) => p.decision === "pending").length ?? 0;
  return (
    <section className="wide townhall" aria-label="Townhall">
      <h2>Townhall</h2>
      <AutopilotBox />
      {!live ? (
        <div className="row">
          <button disabled={busy} onClick={() => act(async () => { const x = await api.callMeeting(); setOpenId(x.meeting.id); })}>Call a Townhall</button>
          <small className="muted">The agents go through approved reports, department work and money since the last one, and propose what each department should do next.</small>
        </div>
      ) : null}
      {m ? (
        <>
          <h3>{m.title} {openId && openId !== live?.id ? <button className="small" onClick={() => setOpenId(null)}>Back</button> : null}</h3>
          <p className={m.status === "open" ? "" : "muted"}>{STATUS[m.status]}{d.cost.modelCalls ? ` Cost so far: $${d.cost.usd.toFixed(3)}.` : ""}</p>
          {d.waitingSince && ["preparing", "auditing"].includes(m.status) ? (
            <p role="status">Waiting for an answer at half price since {new Date(d.waitingSince).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. It mostly takes less than an hour, at most a day. It goes on by itself.</p>
          ) : null}
          {d.items.filter((it) => it.kind === "review").map((it) => (
            <details key={it.id} className="card" open><summary><strong>What worked, what didn't</strong></summary><ReportBody md={it.body_md} /></details>
          ))}
          {m.chief_summary ? <article className="card"><header><strong>Chief of Staff</strong></header><p>{m.chief_summary}</p></article> : null}
          {m.audit_notes ? <article className="card"><header><strong>Auditor</strong></header><p>{m.audit_notes}</p></article> : null}
          {d.proposals.length ? (
            <>
              <h3>Proposals ({d.proposals.length}{pending ? `, ${pending} to decide` : ""})</h3>
              {d.proposals.map((p) => (
                <ProposalCard key={p.id} p={p} d={d} busy={busy} note={notes[p.id] ?? ""} setNote={(v) => setNotes({ ...notes, [p.id]: v })}
                  decide={(decision) => act(() => api.decideProposal(m.id, p.id, decision, notes[p.id] ?? ""))}
                  openTask={(tid) => select({ kind: "task", id: tid })} />
              ))}
            </>
          ) : m.status === "open" ? <p className="muted">No proposals this time.</p> : null}
          {m.status === "closed" && m.minutes_md ? (
            <details open={!!openId}><summary>Minutes</summary><ReportBody md={m.minutes_md} /></details>
          ) : null}
          <details>
            <summary>Agenda ({d.items.length} items)</summary>
            {d.items.map((it) => (
              <details key={it.id} className="item">
                <summary>{it.position}. {ITEM_KIND[it.kind]}: {it.title}</summary>
                <ReportBody md={it.body_md} />
              </details>
            ))}
          </details>
          {m.status === "open" || m.status === "preparing" || m.status === "auditing" ? (
            <div className="row">
              {m.status === "open" ? <button className="ok" disabled={busy || pending > 0} title={pending ? "Decide every proposal first" : ""} onClick={() => act(() => api.closeMeeting(m.id))}>Close the meeting</button> : null}
              <button className="small" disabled={busy} onClick={() => act(() => api.cancelMeeting(m.id))}>Cancel the meeting</button>
            </div>
          ) : null}
        </>
      ) : null}
      {past.length ? (
        <>
          <h3>Past Townhalls</h3>
          <ul>{past.map((x) => <li key={x.id}><button className="link" onClick={() => setOpenId(x.id)}>{x.title}</button> <small className="muted">{x.proposals} proposal(s), {x.dissent} dissent</small></li>)}</ul>
        </>
      ) : null}
    </section>
  );
}

function ProposalCard({ p, d, busy, note, setNote, decide, openTask }: {
  p: Proposal; d: MeetingDetail; busy: boolean; note: string; setNote: (v: string) => void;
  decide: (x: "approved" | "rejected" | "deferred") => void; openTask: (id: string) => void;
}) {
  const from = d.items.find((it) => it.id === p.item_id);
  const dissent = d.dissent.filter((x) => x.proposal_id === p.id);
  return (
    <article className={`card proposal ${p.auditor_stance === "dissent" ? "dissent" : ""}`}>
      <header>
        <span className="gate">{p.kind === "implement" ? "Do" : "Decide"}</span> <strong>{p.title}</strong>
        <small className="muted"> → {p.department_name}</small>
      </header>
      {p.purpose ? <p>{p.purpose}</p> : null}
      <p className="muted">
        {from ? `From: ${from.title}. ` : ""}
        {p.measure ? `Should bring ${MEASURE[p.measure] ?? p.measure}; checked at the next Townhall. ` : ""}
        {p.required_gates.length ? `Needs approval for ${p.required_gates.map((g) => `${g} (${GATE[g] ?? g})`).join(", ")}. ` : ""}
        Auditor: {p.auditor_stance === "dissent" ? "dissents" : p.auditor_stance === "agree" ? "agrees" : "not reviewed"}.
      </p>
      {dissent.map((x) => <p key={x.id} className="error">Dissent: {x.body}</p>)}
      {p.decision === "pending" && d.meeting.status === "open" ? (
        <div className="row">
          <input className="small" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Decision note" />
          <button className="small ok" disabled={busy} onClick={() => decide("approved")}>Approve</button>
          <button className="small danger" disabled={busy} onClick={() => decide("rejected")}>Reject</button>
          <button className="small" disabled={busy} onClick={() => decide("deferred")}>Later</button>
        </div>
      ) : p.decision !== "pending" ? (
        <p>
          <strong>{p.decision === "approved" ? "Approved" : p.decision === "rejected" ? "Rejected" : "Deferred"}</strong>
          {p.decision_note ? `: ${p.decision_note}` : ""}
          {p.follow_up_task_id ? <> · <button className="link" onClick={() => openTask(p.follow_up_task_id!)}>open the task</button></> : null}
        </p>
      ) : null}
    </article>
  );
}
