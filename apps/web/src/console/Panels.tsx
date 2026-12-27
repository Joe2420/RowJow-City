import { useEffect, useMemo, useState, type ReactElement } from "react";
import { api, type Approval, type CodeInfo, type Costs, type MediaLibrary, type MediaRender, type Task, type TaskDetail } from "../api";
import { useTown } from "../store";
import { MOOD_COLOR, MOOD_LABEL, agentViews, inTown, describe } from "../town/sim";
import { TownNow } from "./TownNow";
import { TownhallSection } from "./Townhall";
import { DepartmentsPanel } from "./Departments";
import { MoneyPanel } from "./Money";
import { TaskNotes } from "./TaskNotes";
import { ProjectsPanel } from "./Projects";
import { Repeats } from "./Repeats";
import { LabEvidence } from "./Lab";

export const ROLE: Record<string, string> = {
  chief_of_staff: "Chief of Staff", department_head: "Department head", project_lead: "Project lead", specialist: "Specialist", auditor: "Auditor",
};
const ACTION: Record<string, string> = { ready: "Mark ready", cancelled: "Cancel", rejected: "Reject", archived: "Archive", completed: "Complete" };
const STATUS_ORDER = ["proposed", "awaiting_approval", "ready", "assigned", "in_progress", "blocked", "review", "approved", "rejected", "completed", "cancelled"];

export function useAct() {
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

/** Pick an active worker in the task's department and hand the task over. */
function AssignControl({ t }: { t: Task }) {
  const act = useAct();
  const agents = useTown((s) => s.agents);
  const workers = agents.filter((a) => a.status === "active" && a.department_id === t.department_id && (a.role === "specialist" || a.role === "project_lead"));
  const [who, setWho] = useState("");
  if (t.status !== "ready" || t.start_when_ready) return null;
  if (!workers.length) return <small className="muted">No agent in this department can take it yet.</small>;
  const pick = who || workers[0]!.id;
  return (
    <>
      <select className="small" value={pick} onChange={(e) => setWho(e.target.value)} aria-label="Assign to">
        {workers.map((a) => <option key={a.id} value={a.id}>{a.display_name}</option>)}
      </select>
      <button className="small ok" onClick={() => act(() => api.assign(t.id, pick), ["tasks"])}>Assign</button>
    </>
  );
}

const OVER = ["approved", "completed", "rejected", "cancelled", "archived"];

/** The tasks this one must wait for: pick one, or take a wait away. Only before work starts. */
function WaitsFor({ t, waits, onDone }: { t: Task; waits: NonNullable<TaskDetail["waitsFor"]>; onDone: () => void }) {
  const act = useAct();
  const tasks = useTown((s) => s.tasks);
  const before = ["proposed", "awaiting_approval", "ready"].includes(t.status);
  if (!before && !waits.length) return null;
  const save = (ids: string[]) => void act(() => api.setWaits(t.id, ids), ["tasks"]).then(onDone);
  const ids = waits.map((w) => w.id);
  const choice = tasks.filter((x) => x.id !== t.id && !ids.includes(x.id) && !OVER.includes(x.status) && !x.dependencies?.includes(t.id));
  const left = waits.some((w) => w.state !== "done");
  return (
    <div className="waits">
      {waits.length ? (
        <ul>{waits.map((w) => (
          <li key={w.id}>
            Starts after "{w.title}" {w.state === "done" ? <small className="muted">(accepted)</small> : w.state === "stopped" ? <small className="error">This one was stopped, so take the wait away or cancel this task.</small> : null}{" "}
            {before ? <button className="small" aria-label={`Don't wait for: ${w.title}`} onClick={() => save(ids.filter((x) => x !== w.id))}>Don't wait</button> : null}
          </li>
        ))}</ul>
      ) : null}
      {before && waits.length < 5 && choice.length ? (
        <label>Start after{" "}
          <select aria-label="Start after" value="" onChange={(e) => { if (e.target.value) save([...ids, e.target.value]); }}>
            <option value="">Choose a task…</option>
            {choice.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select>
        </label>
      ) : null}
      {before && left ? <p className="muted">{t.start_when_ready ? "It starts by itself once these are accepted." : `${t.status === "ready" ? "Assign it" : "Mark it ready and assign it"}: it then starts by itself once these are accepted.`} The agent gets their results.</p> : null}
    </div>
  );
}

export function TaskRow({ t }: { t: Task }) {
  const act = useAct();
  const tasks = useTown((s) => s.tasks);
  const waits = t.dependencies?.length && ["proposed", "awaiting_approval", "ready"].includes(t.status)
    ? tasks.filter((x) => t.dependencies!.includes(x.id) && !["approved", "completed", "archived"].includes(x.status)).map((x) => `"${x.title}"`) : [];
  const select = useTown((s) => s.select);
  const next: Record<string, string[]> = {
    proposed: ["ready", "cancelled"], awaiting_approval: ["ready", "rejected"], ready: ["cancelled"], assigned: ["ready", "cancelled"],
    in_progress: ["cancelled"], blocked: ["ready", "cancelled"], rejected: ["ready", "archived"], approved: ["completed"], completed: ["archived"], cancelled: ["ready", "archived"],
  };
  return (
    <li className="task">
      <button className="link" onClick={() => select({ kind: "task", id: t.id })}>{t.title}</button>
      {t.status === "blocked" && t.status_note ? <small className="error"> {t.status_note}</small> : null}
      {t.status === "in_progress" && t.status_note ? <small className="muted"> {t.status_note}…</small> : null}
      {waits.length ? <small className="muted"> {t.start_when_ready ? "starts by itself after" : "waits for"} {waits.join(" and ")}</small> : null}
      {t.reviewer_outcome ? <small className="muted"> review: {t.reviewer_outcome.verdict.replace("_", " ")}</small> : null}
      {t.required_gates.length ? <small className="muted"> needs {t.required_gates.join(", ")}</small> : null}
      <span className="row">
        <AssignControl t={t} />
        {["review", "approved", "completed"].includes(t.status) ? <button className="small" onClick={() => select({ kind: "task", id: t.id })}>Redo or reject…</button> : null}
        {(next[t.status] ?? []).map((to) => (
          <button key={to} className="small" onClick={() => act(() => api.moveTask(t.id, to), ["tasks"])}>{t.status === "cancelled" && to === "ready" ? "Take up again" : ACTION[to] ?? to}</button>
        ))}
      </span>
    </li>
  );
}

/**
 * The owner's own say on an answer: send it back to be redone with notes, or reject it.
 * Works in review, after the Auditor accepted it, and after it was completed.
 */
function JudgeAnswer({ t }: { t: Task }) {
  const act = useAct();
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (to: "in_progress" | "rejected") => {
    setBusy(true);
    void act(() => api.moveTask(t.id, to, notes.trim()), ["tasks"]).finally(() => { setBusy(false); setNotes(""); });
  };
  return (
    <article className="card judge">
      <header><strong>Not happy with this answer?</strong></header>
      <textarea aria-label="What should change" rows={3} maxLength={480} placeholder="What is wrong or missing (the agent reads this when it redoes the work)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="row">
        <button disabled={busy} onClick={() => go("in_progress")}>Send back to redo</button>
        <button className="danger" disabled={busy} onClick={() => go("rejected")}>Reject answer</button>
      </div>
      {t.status === "completed" ? <p className="muted">Follow-up work the Townhall already made from this answer is not undone.</p> : null}
    </article>
  );
}

const safeHref = (u: string) => (/^https?:\/\//i.test(u) ? u : undefined);

/**
 * Minimal Markdown for agent reports: headings, bullets and paragraphs, all as
 * text nodes. Reports are model output, so nothing is ever injected as HTML.
 */
/** **bold** spans as React elements; everything else stays plain text. */
function inline(text: string): ReactElement {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((p, k) => (/^\*\*[^*]+\*\*$/.test(p) ? <strong key={k}>{p.slice(2, -2)}</strong> : p))}</>;
}

export function ReportBody({ md }: { md: string }) {
  const out: ReactElement[] = [];
  let para: string[] = [];
  let items: { depth: number; text: string }[] = [];
  const flush = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join(" "))}</p>);
    if (items.length) out.push(<ul key={out.length}>{items.map((it, k) => <li key={k} style={{ marginLeft: `${it.depth * 1.2}em` }}>{inline(it.text)}</li>)}</ul>);
    para = [];
    items = [];
  };
  let code: string[] | null = null;
  for (const raw of md.replace(/\r/g, "").split("\n")) {
    // Fenced blocks (patches, logs) are shown as plain preformatted text.
    if (/^\s*```/.test(raw)) {
      if (code) { out.push(<pre key={out.length} className="code">{code.map((l, k) => <span key={k} className={l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : undefined}>{l}{"\n"}</span>)}</pre>); code = null; }
      else { flush(); code = []; }
      continue;
    }
    if (code) { code.push(raw); continue; }
    const line = raw.replace(/\s+$/, "");
    const h = /^(#{1,4})\s+(.*)$/.exec(line.trim());
    const li = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    const src = /^\s*(\[\d+\]\s.*)$/.exec(line);
    if (!line.trim()) flush();
    else if (h) { flush(); out.push(h[1]!.length <= 1 ? <h3 key={out.length}>{inline(h[2]!)}</h3> : <h4 key={out.length}>{inline(h[2]!)}</h4>); }
    else if (li || src) {
      if (para.length) { const keep = items; items = []; flush(); items = keep; }
      items.push(li ? { depth: Math.min(3, Math.floor(li[1]!.replace(/\t/g, "  ").length / 2)), text: li[2]! } : { depth: 0, text: src![1]! });
    } else {
      if (items.length) flush();
      para.push(line.trim());
    }
  }
  if (code) out.push(<pre key={out.length} className="code">{code.join("\n")}</pre>);
  flush();
  return <div className="report">{out}</div>;
}

const money = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;

/** One task: status, the latest report with its checks, the reviewer's verdict, sources and what it cost. */
export function TaskDetailView({ id, inDrawer = false }: { id: string; inDrawer?: boolean }) {
  const tasks = useTown((s) => s.tasks);
  const agents = useTown((s) => s.agents);
  const act = useAct();
  const [d, setD] = useState<TaskDetail | null>(null);
  const [err, setErr] = useState("");
  const stamp = tasks.find((t) => t.id === id)?.updated_at;
  const waitStamp = tasks.filter((t) => d?.task.dependencies?.includes(t.id)).map((t) => t.status).join();
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    api.task(id).then((x) => { if (live) setD(x); }, (e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [id, stamp, waitStamp, again]);
  if (err) return <p className="error">{err.replace(/_/g, " ")}</p>;
  if (!d) return <p className="muted">Loading…</p>;
  const t = d.task;
  const name = (ref?: string | null) => {
    const aid = ref?.startsWith("agent:") ? ref.slice(6) : ref;
    return agents.find((a) => a.id === aid)?.display_name ?? (ref?.startsWith("owner:") ? "you" : ref ?? "");
  };
  const c = d.report?.checks;
  return (
    <>
      {/* The drawer names only tasks in the console's list; an older one names itself. */}
      {inDrawer && stamp ? null : <h2>{t.title}</h2>}
      <dl className="facts">
        <div><dt>Status</dt><dd>{t.status.replace(/_/g, " ")}</dd></div>
        <div><dt>Who</dt><dd>{t.assignees.length ? t.assignees.map(name).join(", ") : "nobody yet"}</dd></div>
        <div><dt>Cost so far</dt><dd>{money(d.cost.usd)} <small className="muted">({d.cost.modelCalls} model call{d.cost.modelCalls === 1 ? "" : "s"})</small></dd></div>
        {d.report ? <div><dt>Report</dt><dd>v{d.report.version}</dd></div> : null}
      </dl>
      {t.purpose ? <p className="lede">Why: {t.purpose}</p> : null}
      {t.status === "blocked" && t.status_note ? <p className="error">Blocked: {t.status_note}</p> : null}
      {d.stuck ? <p className="muted">{d.stuck.text}</p> : null}
      {t.status === "cancelled" && t.status_note ? <p className="muted">{t.status_note}</p> : null}
      {t.status === "in_progress" && t.status_note ? <p className="muted">Now: {t.status_note}…</p> : null}
      {d.savedStep && ["blocked", "ready", "assigned"].includes(t.status) ? <p className="muted">Saved so far: {d.savedStep.step.charAt(0).toLowerCase() + d.savedStep.step.slice(1)}. The next try goes on from there, so that part is not paid for twice. If you change the task or add a comment, it starts over.</p> : null}
      {d.memory?.length ? (
        <details>
          <summary>Looked in memory first: {d.memory.map((m) => `${m.agent} (${m.found.length || "nothing yet"})`).join(", ")}</summary>
          <ul className="plain">{d.memory.flatMap((m) => m.found.map((f, i) => <li key={`${m.agentId}${i}`}>{f.kind === "works" ? "Worked before" : "Went wrong before"}: {f.text}</li>))}</ul>
        </details>
      ) : null}
      <WaitsFor t={t} waits={d.waitsFor ?? []} onDone={() => setAgain((n) => n + 1)} />
      <div className="row"><AssignControl t={t} /></div>
      <TaskNotes taskId={t.id} status={t.status} />
      {t.status === "approved" ? (
        <p className="muted">
          The Auditor accepted this, so nothing is needed from you. The next Townhall turns it into next steps and marks it done.{" "}
          <button className="small" onClick={() => act(() => api.moveTask(t.id, "completed"), ["tasks"])}>Mark done now</button>
        </p>
      ) : null}
      {["review", "approved", "completed"].includes(t.status) && t.assignees.length ? <JudgeAnswer t={t} /> : null}
      {t.reviewer_outcome ? (
        <article className="card">
          <header><strong>Audit &amp; Review: {t.reviewer_outcome.verdict.replace("_", " ")}</strong>{t.reviewed_by ? <small className="muted"> by {name(t.reviewed_by)}</small> : null}</header>
          {t.reviewer_outcome.notes ? <p>{t.reviewer_outcome.notes}</p> : null}
        </article>
      ) : null}
      {t.status === "completed" && t.status_note ? (/^The (video|studio) failed/.test(t.status_note) ? <p className="error">{t.status_note}</p> : <p className="muted">Now: {t.status_note}…</p>) : null}
      {!d.report && !["assigned", "in_progress"].includes(t.status) ? <StudioPick key={`s${t.updated_at}`} taskId={t.id} fallback={<LookControl key={t.updated_at} taskId={t.id} handedIn={0} />} /> : null}
      {d.report ? (
        <>
          <h3>Report v{d.report.version}</h3>
          {c?.kind === "code" ? (
            <>
              <p className={c.ok ? "muted" : "error"}>Checks {c.ok ? "passed" : "failed"} on exactly this patch{c.problems.length ? `: ${c.problems.join(" ")}` : "."}</p>
              {c.protected?.length ? <p className="error">Changes the Town's own controls: {c.protected.join(", ")}</p> : null}
              <PushControl t={t} />
            </>
          ) : c?.kind === "finance" ? (
            <p className="muted">Figures at the end come straight from the Town's records.</p>
          ) : c?.kind === "paper" ? (
            <p className="muted">Paper trades only. Follow them on the paper desk in the Trading OS panel.</p>
          ) : c?.kind === "media" ? (
            <>
              <VideoPlayer taskId={t.id} version={c.renderVersion ?? 1} ok={c.ok} problems={c.problems} vertical={c.format === "vertical"} />
              {["assigned", "in_progress"].includes(t.status) ? null : <LookControl taskId={t.id} handedIn={c.renderVersion ?? 1} />}
            </>
          ) : c && ["approved", "completed"].includes(t.status) ? (
            <>
              <p className={c.ok ? "muted" : "error"}>Citation check {c.ok ? "passed" : "failed"}: {Math.round((c.citedParagraphShare ?? 0) * 100)}% of paragraphs cite a source{c.problems.length ? `; ${c.problems.join("; ")}` : ""}.</p>
              <UseAsStyleGuide taskId={t.id} />
            </>
          ) : c ? <p className={c.ok ? "muted" : "error"}>Citation check {c.ok ? "passed" : "failed"}: {Math.round((c.citedParagraphShare ?? 0) * 100)}% of paragraphs cite a source{c.problems.length ? `; ${c.problems.join("; ")}` : ""}.</p> : null}
          <ReportBody md={d.report.body_md} />
        </>
      ) : <p className="muted">No report yet.</p>}
      {d.sources.length ? (
        <>
          <h3>Pages read ({d.sources.length})</h3>
          <ol className="sources">{d.sources.map((s) => <li key={s.id}><a href={safeHref(s.final_url)} target="_blank" rel="noopener noreferrer">{s.title || s.final_url}</a></li>)}</ol>
        </>
      ) : null}
    </>
  );
}

/** Video and Media follows a researched style guide: show it, or ask Research for one. */
export function StyleGuideControl() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.styleGuide>> | null>(null);
  const [busy, setBusy] = useState(false);
  const setError = useTown((s) => s.setError);
  const select = useTown((s) => s.select);
  const load = () => api.styleGuide().then(setInfo, () => undefined);
  useEffect(() => { void load(); }, []);
  if (!info) return null;
  const waiting = info.latest && info.latest.task_id !== info.current?.taskId ? info.latest : null;
  return (
    <div className="card">
      <strong>Video style guide</strong>
      {info.current
        ? <p>The Producer follows <button className="link" onClick={() => select({ kind: "task", id: info.current!.taskId })}>{info.current.title}</button>.</p>
        : <p className="muted">None yet: the Producer uses its built-in rules.</p>}
      {waiting ? <p className="muted">Being researched: <button className="link" onClick={() => select({ kind: "task", id: waiting.task_id })}>{waiting.title}</button> ({waiting.status.replace("_", " ")}). It is used once the Auditor approves it.</p> : null}
      <button disabled={busy} onClick={async () => {
        setBusy(true);
        try { await api.researchStyleGuide(); await load(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>Research what goes viral now</button>
    </div>
  );
}

/** Finance and Operations: ask the Finance Analyst for this month's report. Read only; nothing is booked or paid. */
export function FinanceControl() {
  const [busy, setBusy] = useState(false);
  const setError = useTown((s) => s.setError);
  const select = useTown((s) => s.select);
  return (
    <div className="card">
      <strong>Finance report</strong>
      <p className="muted">The Finance Analyst reads the money records and model costs and explains them, with actual, forecast and paper kept apart. It never books, spends or moves money.</p>
      <button disabled={busy} onClick={async () => {
        setBusy(true);
        try { const out = await api.financeReport(); select({ kind: "task", id: out.taskId }); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>Write this month's finance report</button>
    </div>
  );
}

/** Any approved report can become the Producer's style guide. */
function UseAsStyleGuide({ taskId }: { taskId: string }) {
  const [done, setDone] = useState(false);
  const setError = useTown((s) => s.setError);
  if (done) return <p className="muted">Now the video style guide.</p>;
  return <button onClick={async () => { try { await api.useAsStyleGuide(taskId); setDone(true); } catch (e) { setError((e as Error).message); } }}>Use as video style guide</button>;
}

/** A drafted video: watch it here, or download it with its captions. Nothing is published from the Town. */
export function VideoPlayer({ taskId, version, ok, problems, vertical = false }: { taskId: string; version: number; ok: boolean; problems: string[]; vertical?: boolean }) {
  if (!ok) return <p className="error">The video did not render{problems.length ? `: ${problems.join(" ")}` : "."}</p>;
  const base = `/api/tasks/${encodeURIComponent(taskId)}/media/${version}`;
  return (
    <div className={vertical ? "video vertical" : "video"}>
      <video controls preload="metadata" src={`${base}/video`} aria-label={`Draft video v${version}`} />
      <p className="muted">Draft v{version}{vertical ? ", 9:16 for Reels, Shorts, TikTok and X" : ""}, not published. <a href={`${base}/video?download=1`} download>Download MP4</a> · <a href={`${base}/captions`} download>Captions (.srt)</a></p>
    </div>
  );
}

/**
 * Pictures and music, made for free on Kaggle (see OPERATIONS): download the
 * picture prompts for this video, drop the pictures into the folder shown,
 * then render the same script again. No model call; the voice and FFmpeg run
 * on the PC as before.
 */
function LookControl({ taskId, handedIn }: { taskId: string; handedIn: number }) {
  const [renders, setRenders] = useState<MediaRender[] | null>(null);
  const [lib, setLib] = useState<MediaLibrary | null>(null);
  const [busy, setBusy] = useState(false);
  const setError = useTown((s) => s.setError);
  const load = () => Promise.all([api.mediaRenders(taskId), api.mediaLibrary()]).then(([r, l]) => { setRenders(r); setLib(l); }, () => undefined);
  useEffect(() => { void load(); }, [taskId]);
  if (!renders?.length || !lib) return null;
  const latest = renders[0]!;
  const scenes = latest.script.length;
  const ready = latest.picturesReady ?? 0;
  const moods = lib.moods.filter((m) => m.tracks > 0).map((m) => m.mood);
  const sep = lib.picturesFolder.includes("\\") ? "\\" : "/";
  return (
    <div className="card">
      <strong>Pictures and music</strong>
      {latest.version !== handedIn && latest.ok ? (
        <VideoPlayer taskId={taskId} version={latest.version} ok vertical={latest.format === "vertical"} problems={[]} />
      ) : null}
      <p className="muted">
        This video: {latest.pictures ? `${latest.pictures} of ${scenes} scenes with a picture` : "no scene pictures yet"}, {latest.charts ? `${latest.charts} chart scene(s), ` : ""}{latest.music ? `music ${latest.music}` : "no music"}.
        {" "}Pictures waiting on your PC: {ready} of {scenes}. Music library: {moods.length ? moods.join(", ") : "empty"}.
      </p>
      {latest.footage_clips ? (
        <p className="muted">
          Cut from {latest.footage_clips} stock clips (Pixabay or Pexels).
          {latest.quality ? <> Quality {latest.quality.score}/100{latest.quality.pass ? "" : " (under the bar of 80)"}{latest.quality.checks.some((c) => !c.ok) ? `: ${latest.quality.checks.filter((c) => !c.ok).map((c) => `${c.name} (${c.detail})`).join(", ")}` : ""}.</> : null}
          {latest.voice_only ? <> <a href={`/api/tasks/${encodeURIComponent(taskId)}/media/${latest.version}/video?variant=voice_only&download=1`} download>Voice-only copy</a> to add a trending sound inside TikTok or Instagram.</> : null}
        </p>
      ) : null}
      <ol className="muted">
        <li><a href={`/api/tasks/${encodeURIComponent(taskId)}/media/${latest.version}/pictures-job`} download>Download the picture prompts</a> and run the pictures notebook on Kaggle with them.</li>
        <li>Put the pictures it makes in <code>{lib.picturesFolder}{sep}{taskId}</code>{moods.length ? null : <> and music tracks in <code>{lib.musicFolder}</code></>}.</li>
        <li>
          <button disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              const r = await api.rerenderMedia(taskId, latest.version);
              if (!r.ok) setError(`The render failed: ${r.output.slice(-200)}`);
              await load();
            } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
          }}>{busy ? "Rendering…" : "Render again with pictures and music"}</button>
        </li>
      </ol>
    </div>
  );
}

/**
 * The Rex and Koda studio. Since 26 Dec 2026 they take turns, so a script has one video; older ones have both, side by side.
 * joe picks the one he likes; the pick is kept so the studio learns which character suits which kind of script.
 */
function StudioPick({ taskId, fallback }: { taskId: string; fallback: ReactElement }) {
  const [renders, setRenders] = useState<MediaRender[] | null>(null);
  const [pick, setPick] = useState<"rex" | "koda" | null>(null);
  const setError = useTown((s) => s.setError);
  useEffect(() => {
    api.mediaRenders(taskId).then(setRenders, () => setRenders([]));
    api.studioPick(taskId).then((p) => setPick(p.pick), () => undefined);
  }, [taskId]);
  if (renders === null) return null;
  const both = (["rex", "koda"] as const).map((who) => ({ who, r: renders.find((x) => x.voice === who) }));
  if (!both.some((b) => b.r)) return fallback;
  if (renders.length === 1) {
    const r = renders[0]!;
    return (
      <div className="card" aria-label="The video">
        <strong>Told by {r.voice === "rex" ? "Rex" : "Koda"}</strong>
        {r.ok ? <VideoPlayer taskId={taskId} version={r.version} ok vertical problems={[]} /> : <p className="muted">This video failed.</p>}
      </div>
    );
  }
  return (
    <div className="card" aria-label="Rex or Koda">
      <strong>Rex or Koda?</strong>
      <p className="muted">The same script, told by both. Pick the one you like: the studio remembers which character suits which kind of script.</p>
      <div className="row">
        {both.map(({ who, r }) => (
          <div key={who} style={{ flex: 1, minWidth: 0 }}>
            <strong>{who === "rex" ? "Rex" : "Koda"}{pick === who ? " (your pick)" : ""}</strong>
            {r?.ok ? <VideoPlayer taskId={taskId} version={r.version} ok vertical problems={[]} /> : <p className="muted">{r ? "This version failed." : "Not made yet."}</p>}
            {r?.ok ? (
              <button className={pick === who ? "ok" : ""} aria-pressed={pick === who} onClick={async () => {
                try { await api.pickStudio(taskId, who); setPick(who); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); }
              }}>{pick === who ? "Picked" : `Pick ${who === "rex" ? "Rex" : "Koda"}`}</button>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** An approved code change: push its branch to GitHub (never to main), then open the pull request there. */
function PushControl({ t }: { t: Task }) {
  const [info, setInfo] = useState<CodeInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const setError = useTown((s) => s.setError);
  useEffect(() => {
    let live = true;
    api.code(t.id).then((x) => { if (live) setInfo(x); }, () => undefined);
    return () => { live = false; };
  }, [t.id, t.status]);
  if (!info) return null;
  const w = info.workspace;
  if (w.pushed_sha) {
    return <p>Pushed to branch <code>{w.branch}</code>. {w.push_url ? <a href={safeHref(w.push_url)} target="_blank" rel="noopener noreferrer">Open a pull request on GitHub</a> : null}</p>;
  }
  if (!["approved", "completed"].includes(t.status) || t.reviewer_outcome?.verdict !== "accepted") return <p className="muted">Branch <code>{w.branch}</code> stays on your PC until the Auditor accepts it and you push it.</p>;
  return (
    <div className="row">
      <button className="ok" disabled={busy} onClick={async () => {
        setBusy(true);
        try { await api.pushCode(t.id); setInfo(await api.code(t.id)); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
      }}>Push branch to GitHub</button>
      <small className="muted">Creates <code>{w.branch}</code> on GitHub. Nothing is merged; you open and merge the pull request yourself.</small>
    </div>
  );
}

/** After a credit top-up: start the model cap again, on a second click so it never happens by accident. */
function ResetModelBudget({ limit, onDone }: { limit: string; onDone: () => Promise<void> }) {
  const act = useAct();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <button onClick={() => setAsking(true)}>I topped up my credits</button>;
  return (
    <div>
      <p>Start the model cap again from $0? The agents can then spend up to {limit} more before the month ends. Your cost records stay as they are.</p>
      <div className="row">
        <button className="ok" disabled={busy} onClick={() => {
          setBusy(true);
          void act(async () => { await api.resetModelBudget(); await onDone(); setAsking(false); }, []).finally(() => setBusy(false));
        }}>Yes, reset to $0</button>
        <button disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  );
}

/** Spend this month against each budget; the model cap is the one that matters in v1. */
export function CostsPanel() {
  const tasks = useTown((s) => s.tasks);
  const [c, setC] = useState<Costs | null>(null);
  const stamp = tasks.map((t) => t.updated_at).sort().at(-1);
  useEffect(() => {
    let live = true;
    api.costs().then((x) => { if (live) setC(x); }, () => undefined);
    return () => { live = false; };
  }, [stamp]);
  if (!c) return null;
  return (
    <section>
      <h2>Spending this month</h2>
      {c.budgets.map((b) => {
        const spent = Number(b.spent_actual), held = Number(b.committed), lim = Number(b.limit_amount);
        const pct = lim > 0 ? Math.min(100, ((spent + held) / lim) * 100) : 0;
        const sym = b.currency === "USD" ? "$" : b.currency === "EUR" ? "€" : `${b.currency} `;
        return (
          <div key={`${b.scope_type}:${b.scope_id}`} className="budget">
            <div>{b.scope_type === "provider" ? `Model calls (${b.scope_id})` : b.name ?? `${b.scope_type} ${b.scope_id}`}: <strong>{sym}{spent.toFixed(2)}</strong> of {sym}{lim.toFixed(2)}{held > 0 ? `, ${sym}${held.toFixed(2)} on hold for running calls` : ""}</div>
            <div className="bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Budget used"><i style={{ width: `${pct}%`, background: pct >= b.warn_at_pct ? "#e05050" : "#4caf50" }} /></div>
            {b.scope_type === "provider" && b.reset_at && new Date(b.reset_at).toISOString().slice(0, 7) === new Date().toISOString().slice(0, 7)
              ? <p className="muted">Counted since your reset on {new Date(b.reset_at).toLocaleDateString()}. All model calls this month: ${(c.modelUsdThisMonth ?? 0).toFixed(2)}.</p> : null}
            {b.scope_type === "provider" && b.scope_id === "anthropic" ? <ResetModelBudget limit={`${sym}${lim.toFixed(2)}`} onDone={async () => setC(await api.costs())} /> : null}
          </div>
        );
      })}
      {c.topTasks.length ? <ul>{c.topTasks.map((t) => <li key={t.id}>{t.title}: {money(Number(t.usd))} ({t.calls} calls)</li>)}</ul> : <p className="muted">No model spending yet this month.</p>}
    </section>
  );
}

/** The 2D console: everything the town shows, as plain lists. */
export function Console() {
  const { tasks, approvals, departments, agents, stop, select, meetings } = useTown();
  const views = useMemo(() => agentViews(inTown(agents, departments), tasks, stop, meetings), [agents, departments, tasks, stop, meetings]);
  const act = useAct();
  const [title, setTitle] = useState("");
  const [picked, setDept] = useState("");
  // Start on a department that has someone to do the work, so a new task can be assigned.
  const staffed = departments.find((d) => agents.some((a) => a.department_id === d.id && a.status === "active" && (a.role === "specialist" || a.role === "project_lead")));
  const dept = picked || staffed?.id || departments[0]?.id || "";
  const byStatus = useMemo(() => STATUS_ORDER.map((s) => [s, tasks.filter((t) => t.status === s)] as const).filter(([, l]) => l.length), [tasks]);
  return (
    <main className="console">
      <TownNow />
      <section>
        <h2>Waiting for you ({approvals.length})</h2>
        {approvals.length ? approvals.map((a) => <ApprovalCard key={a.id} a={a} />) : <p className="muted">Nothing is waiting for you.</p>}
      </section>
      <section>
        <h2>Tasks</h2>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const d = dept; if (title.trim() && d) void act(() => api.createTask(title.trim(), d), ["tasks"]).then(() => setTitle("")); }}>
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
        <Repeats />
      </section>
      <section className="agents">
        <h2>Agents ({views.length})</h2>
        <table>
          <thead><tr><th>Name</th><th>Role</th><th>Department</th><th>Now</th></tr></thead>
          <tbody>
            {views.map((v) => (
              <tr key={v.id}>
                <td><button className="link" onClick={() => select({ kind: "agent", id: v.id })}>{v.name}</button></td><td>{ROLE[v.role] ?? v.role}</td><td>{departments.find((d) => d.id === v.departmentId)?.name ?? "Whole town"}</td>
                <td><i className="dot" style={{ background: MOOD_COLOR[v.mood] }} />{MOOD_LABEL[v.mood]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!views.length ? <p className="muted">No agents yet. Run <code>pnpm agents:setup</code> to staff Research &amp; Strategy.</p> : null}
      </section>
      <DepartmentsPanel />
      <TownhallSection />
      <CostsPanel />
      <MoneyPanel />
      <ProjectsPanel />
      <LabEvidence />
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
