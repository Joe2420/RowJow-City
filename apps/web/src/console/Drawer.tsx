import { Repeats } from "./Repeats";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { boardHouse, useVillageBoard, useVillagePolling } from "../town/villageBoard";
import { api, type Task } from "../api";
import { useTown, type Selection } from "../store";
import { townPlan } from "../town/layout";
import { DEPT_ACCENTS } from "../town/labels";
import { MOOD_COLOR, MOOD_LABEL, agentViews, type AgentView } from "../town/sim";
import { TownhallSection } from "./Townhall";
import { signText } from "./Money";
import { LabEvidence } from "./Lab";
import { DepartmentSettings } from "./Departments";
import { AgentResults, AgentRights } from "./AgentProfile";
import { Instructions } from "./Instructions";
import { Memory } from "./Memory";
import { Channel } from "./Channel";
import { VideoLab } from "./VideoLab";
import { OwnScript } from "./OwnScript";
import { PaperDesk } from "./PaperDesk";
import { ApprovalCard, FinanceControl, ROLE, StyleGuideControl, TaskDetailView, TaskRow, useAct } from "./Panels";

/**
 * The details window: what opens when you click a building, an agent or a
 * task. One frame for all of them: a header that says what you are looking at
 * (with Back to where you came from), tabs that split the content into calm
 * pieces, and a width you choose (drag the left edge, or the width button).
 */

type Picked = Exclude<Selection, null>;
interface Tab { id: string; label: string; count?: number; body: () => ReactNode }

const OPEN = ["proposed", "awaiting_approval", "ready", "assigned", "in_progress", "blocked", "review", "approved", "rejected"];
const DONE = ["completed", "cancelled", "archived"];
const STATUS_WORD: Record<string, string> = {
  proposed: "Proposed", awaiting_approval: "Needs your OK", ready: "Ready", assigned: "Assigned", in_progress: "Working",
  blocked: "Blocked", review: "In review", approved: "Accepted", rejected: "Rejected", completed: "Done", cancelled: "Cancelled", archived: "Archived",
};
const STATUS_TONE: Record<string, string> = {
  awaiting_approval: "warn", blocked: "bad", in_progress: "ok", assigned: "info", review: "violet", approved: "ok", rejected: "bad", completed: "dim", cancelled: "dim", archived: "dim",
};

export function StatusPill({ status }: { status: string }) {
  return <span className={`pill ${STATUS_TONE[status] ?? ""}`}>{STATUS_WORD[status] ?? status.replace(/_/g, " ")}</span>;
}

/** Department tools: the department-specific controls get a tab of their own. */
const TOOLS: Record<string, { label: string; body: () => ReactElement; more?: { label: string; body: () => ReactElement } }> = {
  "Video and Media": { label: "Channel", body: () => <Channel />, more: { label: "Video Lab", body: () => <><OwnScript /><VideoLab /><StyleGuideControl /></> } },
  "Trading Lab": { label: "Lab results", body: () => <LabEvidence /> },
  "Trading OS": { label: "Paper desk", body: () => <PaperDesk /> },
  "Finance and Operations": { label: "Finance report", body: () => <FinanceControl /> },
};

// Width: three presets plus whatever you drag to. Remembered on this PC.
const WIDTH_KEY = "rowjow.drawer.width";
const PRESETS = [640, 900, 1240];
const MIN_W = 380;
const maxWidth = () => Math.max(MIN_W, window.innerWidth - 24);
const clampW = (w: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_W, w)));
function savedWidth(): number {
  const n = Number(globalThis.localStorage?.getItem(WIDTH_KEY));
  return Number.isFinite(n) && n >= MIN_W ? n : PRESETS[0]!;
}

// The tab you last used per building, so reopening it lands where you left off.
const lastTab = new Map<string, string>();
const keyOf = (s: Picked) => ("id" in s ? `${s.kind}:${s.id}` : s.kind);

/** The accent colour of a department, the same as its building in the town. */
function useAccent(departmentId: string | null | undefined): string {
  const departments = useTown((s) => s.departments);
  return useMemo(() => {
    if (!departmentId) return "#ffd23f";
    const plan = townPlan(departments);
    const d = departments.find((x) => x.id === departmentId);
    const top = d?.parent_id ?? departmentId;
    return DEPT_ACCENTS[(plan.accentIndex.get(top) ?? 0) % DEPT_ACCENTS.length]!;
  }, [departments, departmentId]);
}

function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className={`stat ${tone ?? ""}`}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

function AgentCard({ v, showDept }: { v: AgentView; showDept?: boolean }) {
  const select = useTown((s) => s.select);
  const departments = useTown((s) => s.departments);
  return (
    <button className="agent-card" onClick={() => select({ kind: "agent", id: v.id })}>
      <i className="dot" style={{ background: MOOD_COLOR[v.mood] }} />
      <span className="agent-card-main">
        <strong>{v.name}</strong>
        <small className="muted">{ROLE[v.role] ?? v.role}{showDept ? ` · ${departments.find((d) => d.id === v.departmentId)?.name ?? "Whole town"}` : ""}</small>
        <small>{MOOD_LABEL[v.mood]}{v.taskTitle ? `: ${v.taskTitle}` : ""}</small>
      </span>
    </button>
  );
}

/** A compact task line: title, status, and what it is doing now. Click to open it. */
function TaskLine({ t }: { t: Task }) {
  const select = useTown((s) => s.select);
  return (
    <li className="task-line">
      <button className="task-line-title" onClick={() => select({ kind: "task", id: t.id })}>{t.title}</button>
      <StatusPill status={t.status} />
      {t.status_note && ["in_progress", "blocked"].includes(t.status) ? <small className={t.status === "blocked" ? "error" : "muted"}>{t.status_note}</small> : null}
    </li>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** Open tasks grouped by status (with their actions), a way to add one, and what finished recently. */
function WorkTab({ departmentId }: { departmentId: string }) {
  const tasks = useTown((s) => s.tasks);
  const act = useAct();
  const [title, setTitle] = useState("");
  const mine = tasks.filter((t) => t.department_id === departmentId);
  const open = OPEN.map((s) => [s, mine.filter((t) => t.status === s)] as const).filter(([, l]) => l.length);
  const done = mine.filter((t) => DONE.includes(t.status)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 8);
  return (
    <>
      <form className="add-task" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void act(() => api.createTask(title.trim(), departmentId), ["tasks"]).then(() => setTitle("")); }}>
        <input placeholder="Give this department a task…" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="New task for this department" />
        <button type="submit" disabled={!title.trim()}>Add task</button>
      </form>
      {open.length ? open.map(([s, list]) => (
        <div key={s} className="group">
          <h3><StatusPill status={s} /> <span className="muted">{list.length}</span></h3>
          <ul className="task-list">{list.map((t) => <TaskRow key={t.id} t={t} />)}</ul>
        </div>
      )) : <Empty>No open tasks. Add one above, or let the Townhall hand out work.</Empty>}
      <Repeats departmentId={departmentId} />
      {done.length ? (
        <details className="group">
          <summary><h3>Recently finished <span className="muted">{done.length}</span></h3></summary>
          <ul className="task-lines">{done.map((t) => <TaskLine key={t.id} t={t} />)}</ul>
        </details>
      ) : null}
    </>
  );
}

function useViews() {
  const { agents, tasks, stop, meetings } = useTown();
  return useMemo(() => agentViews(agents, tasks, stop, meetings), [agents, tasks, stop, meetings]);
}

interface View { eyebrow: ReactNode; title: ReactNode; chips?: ReactNode; accent: string; tabs: Tab[]; defaultTab?: string }

function useDepartmentView(id: string): View {
  const { departments, tasks, pnl, select } = useTown();
  const views = useViews();
  const d = departments.find((x) => x.id === id);
  const accent = useAccent(id);
  const parent = d?.parent_id ? departments.find((x) => x.id === d.parent_id) : undefined;
  const subs = departments.filter((x) => x.parent_id === id);
  const mine = views.filter((v) => v.departmentId === id);
  const busy = mine.filter((v) => ["working", "reviewing", "overseeing", "queued"].includes(v.mood)).length;
  const open = tasks.filter((t) => t.department_id === id && OPEN.includes(t.status));
  const needsYou = open.filter((t) => t.status === "awaiting_approval" || (t.status === "blocked" && t.inputs?.secondTry)).length;
  const m = pnl?.departments.find((x) => x.departmentId === id);
  const tool = d ? TOOLS[d.name] : undefined;
  const board = useVillageBoard((x) => x.board);
  useVillagePolling(!!d);
  const live = boardHouse(board, d?.name);
  const overview = () => (
    <>
      <div className="stats">
        <Stat label="agents" value={mine.length} />
        <Stat label="working now" value={busy} tone={busy ? "ok" : undefined} />
        <Stat label="open tasks" value={open.length} />
        <Stat label="need you" value={needsYou} tone={needsYou ? "warn" : undefined} />
        {m ? <Stat label="net this month" value={`${m.total.net < 0 ? "−" : ""}€${Math.abs(m.total.net).toFixed(2)}`} tone={m.total.net < 0 ? "bad" : m.total.net > 0 ? "ok" : undefined} /> : null}
      </div>
      {d?.purpose ? <p className="lede">{d.purpose}</p> : null}
      {live || (subs.length && board && subs.some((x) => boardHouse(board, x.name))) ? (
        <div className="live-house">
          {live ? (
            <>
              <h3>Now <span className={`town-live ${live.status}`}>{live.status}</span></h3>
              <p><strong>{live.headline}</strong></p>
              <ul>{live.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </>
          ) : <p>The village's houses hand their work to each other; the village board shows how.</p>}
          <button onClick={() => window.dispatchEvent(new CustomEvent("rowjow:view", { detail: "trading" }))}>{d?.name === "Backtesting" ? "Watch the backtest agent trade" : "Open the trading screen"}</button>
        </div>
      ) : null}
      {m ? (
        <p className="muted">This month: earned €{m.total.revenue.toFixed(2)}, spent €{m.total.costs.toFixed(2)}{subs.length ? " (with its houses)" : ""}. Last 30 days: {signText(m.trailing30Net)}.</p>
      ) : null}
      {subs.length ? (
        <>
          <h3>Village houses <span className="muted">{subs.length}</span></h3>
          <div className="tiles">
            {subs.map((x) => {
              const n = views.filter((v) => v.departmentId === x.id).length;
              const t = tasks.filter((k) => k.department_id === x.id && OPEN.includes(k.status)).length;
              return (
                <button key={x.id} className="tile" onClick={() => select({ kind: "department", id: x.id })}>
                  <strong>{x.name}</strong>
                  <small className="muted">{n} agent{n === 1 ? "" : "s"} · {t} open task{t === 1 ? "" : "s"}</small>
                </button>
              );
            })}
          </div>
        </>
      ) : null}
      <h3>Agents <span className="muted">{mine.length}</span></h3>
      {mine.length ? <div className="cards">{mine.map((v) => <AgentCard key={v.id} v={v} />)}</div> : <Empty>No agents here yet.</Empty>}
      {open.length ? (
        <>
          <h3>Open tasks <span className="muted">{open.length}</span></h3>
          <ul className="task-lines">{open.slice(0, 6).map((t) => <TaskLine key={t.id} t={t} />)}</ul>
          {open.length > 6 ? <p className="muted">And {open.length - 6} more on the Work tab.</p> : null}
        </>
      ) : null}
    </>
  );
  const tabs: Tab[] = [{ id: "overview", label: "Overview", body: overview }];
  if (tool) tabs.push({ id: "tool", label: tool.label, body: tool.body });
  if (tool?.more) tabs.push({ id: "tool2", label: tool.more.label, body: tool.more.body });
  tabs.push({ id: "work", label: "Work", count: open.length, body: () => <WorkTab departmentId={id} /> });
  if (d) tabs.push({ id: "settings", label: "Settings", body: () => <DepartmentSettings key={d.id} d={d} /> });
  return {
    accent,
    eyebrow: parent ? <>Department · <button className="crumb" onClick={() => select({ kind: "department", id: parent.id })}>{parent.name}</button> village</> : subs.length ? "Department · village" : "Department",
    title: d?.name ?? "Department",
    chips: m ? <span className={`pill money ${m.sign}`}>{signText(m.trailing30Net)} / 30 days</span> : null,
    tabs,
    defaultTab: tool ? "tool" : "overview",
  };
}

function useAgentView(id: string): View {
  const { agents, departments, tasks, select } = useTown();
  const act = useAct();
  const views = useViews();
  const a = agents.find((x) => x.id === id);
  const v = views.find((x) => x.id === id);
  const accent = useAccent(a?.department_id);
  const dept = departments.find((d) => d.id === a?.department_id);
  const theirs = tasks.filter((t) => t.assignees.includes(id) || t.lead_agent_id === id);
  const open = theirs.filter((t) => OPEN.includes(t.status));
  const done = theirs.filter((t) => DONE.includes(t.status)).sort((x, y) => y.updated_at.localeCompare(x.updated_at)).slice(0, 8);
  const current = v?.taskTitle ? open.find((t) => t.title === v.taskTitle) : undefined;
  const overview = () => (
    <>
      <div className="now card" style={{ borderColor: v ? MOOD_COLOR[v.mood] : undefined }}>
        <span className="eyebrow">Right now</span>
        <p className="now-line"><i className="dot" style={{ background: v ? MOOD_COLOR[v.mood] : "#5c6270" }} /> <strong>{v ? MOOD_LABEL[v.mood] : "Retired"}</strong></p>
        {current ? <p><button className="link" onClick={() => select({ kind: "task", id: current.id })}>{current.title}</button>{current.status_note ? <small className="muted"> · {current.status_note}</small> : null}</p> : v?.taskTitle ? <p>{v.taskTitle}</p> : null}
      </div>
      {a?.mission ? <><h3>Mission</h3><p className="lede">{a.mission}</p></> : null}
      {open.length ? <><h3>On its desk <span className="muted">{open.length}</span></h3><ul className="task-lines">{open.slice(0, 5).map((t) => <TaskLine key={t.id} t={t} />)}</ul></> : null}
      {a ? (
        <div className="actions">
          {a.status !== "active" && a.status !== "retired" ? <button className="ok" onClick={() => act(() => api.setAgentStatus(a.id, "active"), ["agents"])}>Activate</button> : null}
          {a.status === "active" ? <button onClick={() => act(() => api.setAgentStatus(a.id, "paused"), ["agents"])}>Pause</button> : null}
          <small className="muted">{a.status === "active" ? "Pausing stops it picking up new work." : a.status === "paused" ? "Paused: it picks up no new work." : null}</small>
        </div>
      ) : null}
    </>
  );
  const work = () => (
    <>
      <h3>Open <span className="muted">{open.length}</span></h3>
      {open.length ? <ul className="task-lines">{open.map((t) => <TaskLine key={t.id} t={t} />)}</ul> : <Empty>Nothing open.</Empty>}
      <h3>Recently finished <span className="muted">{done.length}</span></h3>
      {done.length ? <ul className="task-lines">{done.map((t) => <TaskLine key={t.id} t={t} />)}</ul> : <Empty>Nothing finished yet.</Empty>}
    </>
  );
  return {
    accent,
    eyebrow: <>{a ? ROLE[a.role] ?? a.role : "Agent"} · {dept ? <button className="crumb" onClick={() => select({ kind: "department", id: dept.id })}>{dept.name}</button> : "Whole town"}</>,
    title: a?.display_name ?? "Agent",
    chips: v ? <span className="pill" style={{ borderColor: MOOD_COLOR[v.mood], color: MOOD_COLOR[v.mood] }}>{MOOD_LABEL[v.mood]}</span> : <span className="pill dim">Retired</span>,
    tabs: [
      { id: "overview", label: "Overview", body: overview },
      { id: "work", label: "Tasks", count: open.length, body: work },
      { id: "results", label: "Results", body: () => <AgentResults key={id} agentId={id} /> },
      ...(a && a.status !== "retired" ? [{ id: "instructions", label: "Instructions", body: () => <Instructions key={id} agentId={id} /> }] : []),
      // Only agents whose own work is reviewed get tested rules from it.
      { id: "memory", label: "Memory", body: () => <Memory key={id} agentId={id} rules={a?.role === "specialist" || a?.role === "project_lead"} /> },
      { id: "rights", label: "Rights", body: () => <AgentRights key={id} agentId={id} /> },
    ],
  };
}

function useHallView(): View {
  const { approvals, killSwitches } = useTown();
  return {
    accent: "#ffd23f",
    eyebrow: "Townhall · the overview",
    title: "Townhall",
    chips: approvals.length ? <span className="pill warn">{approvals.length} waiting for you</span> : <span className="pill dim">Nothing waiting</span>,
    tabs: [
      { id: "waiting", label: "Waiting for you", count: approvals.length, body: () => (
        <>
          <p className="muted">Requests that need your OK. The Chief of Staff works here.</p>
          {approvals.length ? <div className="stack">{approvals.map((a) => <ApprovalCard key={a.id} a={a} />)}</div> : <Empty>Nothing is waiting for you.</Empty>}
        </>
      ) },
      { id: "townhall", label: "Meetings", body: () => <TownhallSection /> },
      { id: "kill", label: "Kill switches", count: killSwitches.length, body: () => (
        killSwitches.length ? <ul className="plain">{killSwitches.map((k) => <li key={k.id} className="card"><strong>{k.scope_type}</strong>: {k.reason}</li>)}</ul> : <Empty>No kill switch is on.</Empty>
      ) },
    ],
    defaultTab: approvals.length ? "waiting" : "townhall",
  };
}

function useAuditView(): View {
  const tasks = useTown((s) => s.tasks);
  const views = useViews();
  const inReview = tasks.filter((t) => t.status === "review");
  const auditors = views.filter((v) => v.role === "auditor");
  return {
    accent: "#c78bff",
    eyebrow: "Independent of every department",
    title: "Audit & Review",
    chips: <span className="pill violet">{inReview.length} in review</span>,
    tabs: [{ id: "overview", label: "Overview", body: () => (
      <>
        <p className="lede">Nothing counts as done until a reviewer here, or you, accepts it.</p>
        <h3>In review <span className="muted">{inReview.length}</span></h3>
        {inReview.length ? <ul className="task-lines">{inReview.map((t) => <TaskLine key={t.id} t={t} />)}</ul> : <Empty>Nothing is waiting for review.</Empty>}
        <h3>Auditors <span className="muted">{auditors.length}</span></h3>
        {auditors.length ? <div className="cards">{auditors.map((v) => <AgentCard key={v.id} v={v} showDept />)}</div> : <Empty>No auditor yet.</Empty>}
      </>
    ) }],
  };
}

function useTaskView(id: string): View {
  const { tasks, departments, select } = useTown();
  const t = tasks.find((x) => x.id === id);
  const accent = useAccent(t?.department_id);
  const dept = departments.find((d) => d.id === t?.department_id);
  return {
    accent,
    eyebrow: <>Task · {dept ? <button className="crumb" onClick={() => select({ kind: "department", id: dept.id })}>{dept.name}</button> : "Town"}</>,
    title: t?.title ?? "Task",
    chips: t ? <StatusPill status={t.status} /> : null,
    tabs: [{ id: "detail", label: "Details", body: () => <TaskDetailView id={id} inDrawer /> }],
  };
}

function useView(s: Picked): View {
  // Every hook runs on every render (React's rule); only the matching view is used.
  const dept = useDepartmentView(s.kind === "department" ? s.id : "");
  const agent = useAgentView(s.kind === "agent" ? s.id : "");
  const hall = useHallView();
  const audit = useAuditView();
  const task = useTaskView(s.kind === "task" ? s.id : "");
  return s.kind === "department" ? dept : s.kind === "agent" ? agent : s.kind === "hall" ? hall : s.kind === "audit" ? audit : task;
}

function labelOf(s: Picked, names: Map<string, string>): string {
  if (s.kind === "hall") return "Townhall";
  if (s.kind === "audit") return "Audit & Review";
  return names.get(s.id) ?? (s.kind === "task" ? "task" : s.kind);
}

/** The width handle on the left edge: drag it, or focus it and use the arrow keys. */
function Resizer({ width, setWidth }: { width: number; setWidth: (w: number) => void }) {
  const drag = useRef(false);
  useEffect(() => {
    const move = (e: PointerEvent) => { if (drag.current) setWidth(clampW(window.innerWidth - e.clientX - 10)); };
    const up = () => { drag.current = false; document.body.classList.remove("resizing"); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [setWidth]);
  return (
    <div
      className="drawer-resize" role="separator" aria-orientation="vertical" aria-label="Window width" tabIndex={0}
      aria-valuenow={width} aria-valuemin={MIN_W} aria-valuemax={maxWidth()}
      onPointerDown={(e) => { e.preventDefault(); drag.current = true; document.body.classList.add("resizing"); }}
      onDoubleClick={() => setWidth(PRESETS[0]!)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") { e.preventDefault(); setWidth(clampW(width + 40)); }
        if (e.key === "ArrowRight") { e.preventDefault(); setWidth(clampW(width - 40)); }
      }}
    />
  );
}

function DrawerBody({ s, onAccent }: { s: Picked; onAccent: (c: string) => void }) {
  const view = useView(s);
  useEffect(() => { onAccent(view.accent); }, [view.accent, onAccent]);
  const k = keyOf(s);
  const first = lastTab.get(k) ?? view.defaultTab ?? view.tabs[0]!.id;
  const [tab, setTabState] = useState(view.tabs.some((t) => t.id === first) ? first : view.tabs[0]!.id);
  const setTab = (id: string) => { lastTab.set(k, id); setTabState(id); };
  const current = view.tabs.find((t) => t.id === tab) ?? view.tabs[0]!;
  return (
    <>
      <header className="drawer-title">
        <span className="eyebrow">{view.eyebrow}</span>
        <h2>{view.title}</h2>
        {view.chips ? <div className="chips">{view.chips}</div> : null}
      </header>
      {view.tabs.length > 1 ? (
        <nav className="tabs" role="tablist" aria-label="Sections">
          {view.tabs.map((t) => (
            <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={t.id === current.id} aria-controls="drawer-tabpanel" onClick={() => setTab(t.id)}>
              {t.label}{t.count ? <b className="count">{t.count}</b> : null}
            </button>
          ))}
        </nav>
      ) : null}
      <div className="drawer-body" id="drawer-tabpanel" role={view.tabs.length > 1 ? "tabpanel" : undefined} aria-labelledby={view.tabs.length > 1 ? `tab-${current.id}` : undefined}>
        {current.body()}
      </div>
    </>
  );
}

/** Details for whatever was clicked in the town, or a task opened from the console. */
export function SidePanel() {
  const { selection, trail, select, back, departments, agents, tasks } = useTown();
  const [width, setW] = useState(savedWidth);
  const setWidth = useCallback((w: number) => { setW(w); try { localStorage.setItem(WIDTH_KEY, String(w)); } catch { /* private mode */ } }, []);
  const names = useMemo(() => new Map<string, string>([...departments.map((d) => [d.id, d.name] as [string, string]), ...agents.map((a) => [a.id, a.display_name] as [string, string]), ...tasks.map((t) => [t.id, t.title] as [string, string])]), [departments, agents, tasks]);
  const ref = useRef<HTMLElement>(null);
  const [accent, setAccent] = useState("#ffd23f");

  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as HTMLElement)?.closest?.("input, textarea, select")) return;
      select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, select]);
  useEffect(() => { ref.current?.scrollTo?.({ top: 0 }); }, [selection]);
  useEffect(() => {
    const f = () => setW((w) => clampW(w));
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);

  if (!selection) return null;
  const shown = clampW(width);
  const next = PRESETS.find((p) => p > shown + 20 && p <= maxWidth());
  const prev = trail[trail.length - 1];
  return (
    <aside className="panel drawer" aria-label="Details" ref={ref} style={{ width: shown, ["--accent" as string]: accent }}>
      <Resizer width={shown} setWidth={setWidth} />
      <div className="drawer-bar">
        {prev ? <button className="small" onClick={back} title="Back">‹ {labelOf(prev, names)}</button> : <span />}
        <span className="drawer-bar-right">
          <button className="small" onClick={() => setWidth(next ?? PRESETS[0]!)} aria-label={next ? "Make the window wider" : "Make the window narrower"} title={next ? "Wider" : "Narrower"}>{next ? "⇤ Wider" : "⇥ Narrower"}</button>
          <button className="small close" aria-label="Close" title="Close (Esc)" onClick={() => select(null)}>×</button>
        </span>
      </div>
      <DrawerBody key={keyOf(selection)} s={selection} onAccent={setAccent} />
    </aside>
  );
}
