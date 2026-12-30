import { useMemo } from "react";
import type { Agent, DeskAgent, DeskEvent, Department, Task, TownEvent } from "../api";
import { useTown } from "../store";
import { describe } from "../town/sim";
import { Office, type OfficeTick } from "./Office";
import { relTime } from "./replay";

/**
 * Any department's walk-in office, built from what the Town already has in the
 * browser: its agents, the task each one is on (and that task's live note), the
 * open tasks on the whiteboard and the department's latest events on the news wall.
 */

const OPEN = new Set(["proposed", "awaiting_approval", "ready", "assigned", "in_progress", "blocked", "review"]);
const ACTIVE = ["in_progress", "review", "blocked", "assigned", "ready", "awaiting_approval"];
const STEP: Record<string, string> = {
  in_progress: "Working on", review: "Waiting for review of", blocked: "Blocked on", assigned: "Next up", ready: "Next up", awaiting_approval: "Waiting for your OK on",
};
const WEEK = 7 * 86_400_000;

/** The task an agent is on now: the most active state first, then the most recently touched. */
export function currentTask(agentId: string, tasks: readonly Task[]): Task | null {
  const mine = tasks.filter((t) => OPEN.has(t.status) && (t.lead_agent_id === agentId || t.assignees.includes(agentId)));
  mine.sort((a, b) => {
    const ra = ACTIVE.indexOf(a.status), rb = ACTIVE.indexOf(b.status);
    return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb) || b.updated_at.localeCompare(a.updated_at);
  });
  return mine[0] ?? null;
}

export function deskAgentFor(a: Agent, house: string, tasks: readonly Task[], last: DeskEvent | null): DeskAgent {
  const t = currentTask(a.id, tasks);
  const status: DeskAgent["status"] = a.status !== "active" ? "off" : !t ? "idle" : t.status === "in_progress" ? "working" : t.status === "review" ? "watching" : "waiting";
  const doing = a.status === "paused" ? "Paused" : a.status !== "active" ? "Not working yet" : t ? `${STEP[t.status] ?? "On"}: ${t.title}${t.status_note ? `. ${t.status_note}` : ""}` : "No task right now";
  return { key: a.id, name: a.display_name, house, kind: "agent", status, doing, last: last ? { at: last.at, text: last.text } : null, next: null };
}

const toneOf = (e: TownEvent): DeskEvent["tone"] => {
  if (e.outcome === "failed" || e.outcome === "refused") return "bad";
  const to = String((e.args_summary ?? {}).to ?? "");
  return to === "approved" || to === "completed" || e.action === "approval.approve" ? "good" : "info";
};

export function DepartmentOffice({ id }: { id: string }) {
  const departments = useTown((s) => s.departments);
  const agents = useTown((s) => s.agents);
  const tasks = useTown((s) => s.tasks);
  const events = useTown((s) => s.events);
  const approvals = useTown((s) => s.approvals);
  const select = useTown((s) => s.select);

  const data = useMemo(() => {
    const dept = departments.find((d) => d.id === id) ?? null;
    const family: Department[] = dept ? [dept, ...departments.filter((d) => d.parent_id === dept.id)] : [];
    const ids = new Set(family.map((d) => d.id));
    const houseName = new Map(family.map((d) => [d.id, d.name]));
    const staff = agents.filter((a) => a.department_id && ids.has(a.department_id) && a.status !== "retired")
      .sort((a, b) => (a.role === "department_head" ? -1 : 0) - (b.role === "department_head" ? -1 : 0) || a.display_name.localeCompare(b.display_name));
    const myTasks = tasks.filter((t) => ids.has(t.department_id));
    const taskIds = new Set(myTasks.map((t) => t.id));
    const staffIds = new Set(staff.map((a) => a.id));
    const names = new Map<string, string>([...agents.map((a) => [a.id, a.display_name] as const), ...departments.map((d) => [d.id, d.name] as const), ...tasks.map((t) => [t.id, t.title] as const)]);
    const mine = events.filter((e) => (e.actor_id && staffIds.has(e.actor_id)) || (e.target_id && (taskIds.has(e.target_id) || ids.has(e.target_id))))
      .slice().reverse()
      .map((e): DeskEvent & { actor: string | null } => ({ at: e.occurred_at, agent: e.actor_type === "agent" ? names.get(e.actor_id ?? "") ?? "An agent" : e.actor_type === "owner" ? "You" : "The Town", text: describe(e, names), tone: toneOf(e), actor: e.actor_id }));
    const desks = staff.map((a) => deskAgentFor(a, houseName.get(a.department_id ?? "") ?? "", tasks, mine.find((e) => e.actor === a.id) ?? null));
    const open = myTasks.filter((t) => OPEN.has(t.status));
    const now = Date.now();
    const done = myTasks.filter((t) => (t.status === "completed" || t.status === "approved") && now - Date.parse(t.updated_at) < WEEK).length;
    const waiting = approvals.filter((ap) => ap.task_id && taskIds.has(ap.task_id)).length;
    const ticker: OfficeTick[] = [
      { key: "open", label: "OPEN TASKS", value: String(open.length) },
      { key: "work", label: "IN PROGRESS", value: String(open.filter((t) => t.status === "in_progress").length) },
      { key: "review", label: "IN REVIEW", value: String(open.filter((t) => t.status === "review").length) },
      { key: "you", label: "WAITING FOR YOU", value: String(waiting) },
      { key: "done", label: "DONE THIS WEEK", value: String(done) },
      { key: "staff", label: "AGENTS", value: `${desks.filter((d) => d.status === "working").length} busy of ${desks.length}` },
    ];
    return { dept, desks, open, mine, ticker };
  }, [id, departments, agents, tasks, events, approvals]);

  if (!data.dept) return <p className="term-empty">This department is not in the Town any more.</p>;
  const { dept, desks, open, mine, ticker } = data;
  const order = (t: Task) => { const i = ACTIVE.indexOf(t.status); return i < 0 ? 99 : i; };
  const board = open.slice().sort((a, b) => order(a) - order(b) || b.updated_at.localeCompare(a.updated_at));
  return (
    <Office
      agents={desks}
      recent={(a) => mine.filter((e) => e.actor === a.key)}
      agentExtra={(a) => {
        const t = currentTask(a.key, open);
        return (
          <p className="floor-actions">
            {t ? <button type="button" className="term-btn" onClick={() => select({ kind: "task", id: t.id })}>Open its task</button> : null}
            <button type="button" className="term-btn" onClick={() => select({ kind: "agent", id: a.key })}>Agent details</button>
          </p>
        );
      }}
      ticker={ticker}
      tickerEmpty=""
      board={{
        title: "TASK BOARD",
        face: <span className="board-line">{open.length ? `${open.filter((t) => t.status === "in_progress").length} in progress · ${open.length} open` : "nothing open"}</span>,
        panel: <>
          <h3>Task board</h3>
          <p className="term-dim">{dept.name}'s open work. Click one to open it.</p>
          <ul className="floor-list">
            {board.slice(0, 14).map((t) => (
              <li key={t.id}>
                <button type="button" className="link" onClick={() => select({ kind: "task", id: t.id })}>{t.title}</button>
                <br /><span className="term-dim">{t.status.replace(/_/g, " ")} · {relTime(t.updated_at)}{t.status_note ? ` · ${t.status_note}` : ""}</span>
              </li>
            ))}
          </ul>
          {!board.length ? <p className="term-dim">No open tasks.</p> : null}
        </>,
      }}
      news={{ items: mine.slice(0, 12), intro: `What happened in ${dept.name} lately.` }}
      intro={<>
        <h3>{dept.name}</h3>
        {dept.purpose ? <p>{dept.purpose}</p> : null}
        <p className="term-dim">Every agent here has a desk. The bubble says what it is doing right now; the whiteboard holds the open tasks and the news wall the latest events.</p>
        {!desks.length ? <p className="term-dim">No agents work here yet.</p> : null}
      </>}
      overflowNote="agents work here; see the department details"
    />
  );
}
