import type { Agent, Department, MeetingSummary, StopState, Task, TownEvent } from "../api";
import type { Errand } from "./errands";

/** What an agent is visibly doing. Derived only from real Town data. */
export type Mood = "idle" | "queued" | "working" | "overseeing" | "reviewing" | "waiting" | "blocked" | "review" | "paused" | "draft" | "meeting" | "errand";
export type Place = { kind: "home" } | { kind: "hall" } | { kind: "audit" } | { kind: "dept"; id: string };

export interface AgentView { id: string; name: string; role: string; departmentId: string | null; mood: Mood; place: Place; taskTitle: string | null }

export const MOOD_COLOR: Record<Mood, string> = {
  idle: "#9fe8ff",
  queued: "#7fb2ff",
  working: "#5cff8a",
  overseeing: "#a8f0b8",
  reviewing: "#e0a8ff",
  waiting: "#ffd23f",
  blocked: "#ff5470",
  review: "#c78bff",
  paused: "#8a8f98",
  draft: "#5c6270",
  meeting: "#ffe9a8",
  errand: "#7ff0e0",
};

export const MOOD_LABEL: Record<Mood, string> = {
  idle: "Idle",
  queued: "Assigned, about to start",
  working: "Working",
  overseeing: "Overseeing the department's work",
  reviewing: "Reviewing",
  waiting: "Waiting for your approval",
  blocked: "Blocked",
  review: "Work handed in for review",
  paused: "Paused",
  draft: "Draft (not active)",
  meeting: "At the Townhall meeting",
  errand: "On the way",
};

// The most pressing task state wins when an agent has several tasks.
const RANK: Record<string, number> = { blocked: 5, awaiting_approval: 4, in_progress: 3, review: 2, assigned: 1 };

/** Everyone who has a place on the map: agents of a closed department have none. */
export function inTown(agents: readonly Agent[], departments: readonly Department[]): Agent[] {
  const open = new Set(departments.map((d) => d.id));
  return agents.filter((a) => !a.department_id || open.has(a.department_id));
}

export function agentViews(agents: readonly Agent[], tasks: readonly Task[], stop: StopState | null, meetings: readonly MeetingSummary[] = [], errands: ReadonlyMap<string, Errand> = new Map()): AgentView[] {
  const halted = !!stop && (stop.globalStop || stop.stopFile);
  // A Townhall in progress: the Chief of Staff prepares it, then an auditor reviews the proposals, both at the hall.
  const preparing = meetings.find((m) => m.status === "preparing");
  const auditing = meetings.find((m) => m.status === "auditing");
  return agents
    .filter((a) => a.status !== "retired")
    .map((a) => {
      const mine = tasks
        .filter((t) => (t.assignees.includes(a.id) || t.lead_agent_id === a.id) && RANK[t.status] !== undefined)
        .sort((x, y) => RANK[y.status]! - RANK[x.status]!);
      const top = mine[0];
      let mood: Mood = "idle";
      let place: Place = { kind: "home" };
      let title = top?.title ?? null;
      // Auditors review any report they did not work on; department heads oversee their department's open work.
      const toReview = a.role === "auditor" ? tasks.find((t) => t.status === "review" && !t.assignees.includes(a.id)) : undefined;
      const overseen = a.role === "department_head" ? tasks.find((t) => t.department_id === a.department_id && ["assigned", "in_progress", "review"].includes(t.status)) : undefined;
      if (a.status === "draft") mood = "draft";
      else if (a.status === "paused" || halted) mood = "paused";
      else if (top?.status === "blocked") mood = "blocked";
      else if (top?.status === "awaiting_approval") { mood = "waiting"; place = { kind: "hall" }; }
      else if (top?.status === "in_progress") mood = "working";
      else if (toReview) { mood = "reviewing"; place = { kind: "audit" }; title = toReview.title; }
      else if (a.role === "chief_of_staff" && preparing) { mood = "working"; place = { kind: "hall" }; title = `Preparing ${preparing.title}`; }
      else if (a.role === "auditor" && auditing) { mood = "reviewing"; place = { kind: "hall" }; title = `Proposals for ${auditing.title}`; }
      // The author waits at home while someone else reviews: work happens where the work is.
      else if (top?.status === "review") mood = "review";
      else if (top?.status === "assigned") mood = "queued";
      else if (overseen) { mood = "overseeing"; title = overseen.title; }
      // Auditors work from the Audit & Review building.
      if (a.role === "auditor" && place.kind === "home") place = { kind: "audit" };
      if (a.role === "chief_of_staff" && place.kind === "home") place = { kind: "hall" };
      // While a Townhall is being held, department heads with nothing pressing sit in on it.
      const held = preparing ?? auditing;
      if (held && a.role === "department_head" && ["idle", "overseeing", "queued", "review"].includes(mood)) { mood = "meeting"; place = { kind: "hall" }; title = held.title; }
      // A short trip for something that just happened (handing over work, handing in a report, a meeting) wins,
      // unless the agent is stopped, blocked or waiting for you.
      const trip = errands.get(a.id);
      if (trip && !["draft", "paused", "blocked", "waiting"].includes(mood)) { mood = "errand"; place = trip.place; title = trip.note; }
      return { id: a.id, name: a.display_name, role: a.role, departmentId: a.department_id, mood, place, taskTitle: title };
    });
}

/** Which data an audit event changes, so the console refetches only that. */
export type Resource = "agents" | "tasks" | "approvals" | "stop" | "killSwitches" | "departments" | "townhall" | "money";

export function resourcesFor(e: TownEvent): Resource[] {
  const a = e.action;
  if (e.outcome === "refused" && !a.startsWith("system.")) return [];
  if (a.startsWith("task.")) return ["tasks"];
  if (a.startsWith("townhall.")) return a === "townhall.decide" ? ["townhall", "tasks"] : ["townhall"];
  if (a.startsWith("approval.")) return ["approvals", "tasks"];
  if (a.startsWith("system.stop")) return ["stop", "agents"];
  if (a.startsWith("kill_switch.")) return ["killSwitches"];
  if (a.startsWith("agent.") || a.startsWith("runtime.agent")) return ["agents"];
  if (a.startsWith("department.")) return ["departments"];
  if (a.startsWith("ledger.") || a === "gateway.model.invoke") return ["money"];
  return [];
}

/** One plain-English line per event for the ticker. */
export function describe(e: TownEvent, names: ReadonlyMap<string, string>): string {
  const who = e.actor_type === "owner" ? "You" : e.actor_type === "agent" ? (names.get(e.actor_id ?? "") ?? "An agent") : e.actor_type === "system" ? "The Town" : "Someone";
  const target = e.target_id ? (names.get(e.target_id) ?? "") : "";
  const args = e.args_summary ?? {};
  const refused = e.outcome === "refused" ? " (refused)" : e.outcome === "failed" ? " (failed)" : "";
  switch (e.action) {
    case "system.stop.set": return `${who} pressed the emergency stop${refused}`;
    case "system.stop.clear": return `${who} cleared the emergency stop${refused}`;
    case "task.create": return `${who} proposed a task: ${String(args.title ?? "")}${refused}`;
    case "task.comment.add": return `${who} commented on a task`;
    case "task.file.add": return `${who} added a file to a task: ${String(args.name ?? "")}`;
    case "task.transition": return `${who} moved a task to ${String(args.to ?? "?").replace("_", " ")}${refused}`;
    case "approval.approve": return `${who} approved a request${refused}`;
    case "approval.reject": return `${who} rejected a request${refused}`;
    case "agent.create": return `${who} hired ${String(args.displayName ?? "an agent")}${refused}`;
    case "agent.clone": return `${who} cloned an agent${refused}`;
    case "agent.status": return `${who} set ${target || "an agent"} to ${String(args.status ?? "?")}${refused}`;
    case "agent.instructions": return args.version
      ? `${who} gave ${target || "an agent"} version ${String(args.version)} of your instructions${refused}`
      : `${who} took your instructions for ${target || "an agent"} away${refused}`;
    case "task.waits_for": return `${who} changed what a task waits for${refused}`;
    case "task.assign_later": return `${who} planned a task to start after another one${refused}`;
    case "task.second_try": return `The Town tries a stuck task once more: ${String(args.title ?? "")}`;
    case "backtest.library_pass": return `${args.agent === "indicators" ? "The indicator tester" : args.agent === "strategies" ? "The strategy hunter" : "The backtest agent"} finished a pass: ${Number(args.tested ?? 0)} checked`;
    case "backtest.critic_review": return args.verdict === "broken"
      ? `The critic broke ${String(args.name ?? "a strategy")}`
      : `The critic tried to break ${String(args.name ?? "a strategy")}${args.verdict === "warning" ? " and has one warning" : " and could not"}`;
    case "channel.queue": return `The Town planned a video for the channel: ${String(args.title ?? "")}`;
    case "channel.hand_over": return e.outcome === "succeeded" ? "The Town handed a video to Buffer for posting" : "Buffer didn't take a video yet";
    case "channel.posted": return `A video went out on ${args.platform === "youtube" ? "YouTube" : "TikTok"}`;
    case "channel.take_back": return "The Town took a scheduled video back";
    case "repeat.add": return `${who} planned a repeating task: ${String(args.title ?? "")}${refused}`;
    case "repeat.edit": return `${who} changed a repeating task${refused}`;
    case "repeat.pause": return `${who} paused a repeating task${refused}`;
    case "repeat.resume": return `${who} resumed a repeating task${refused}`;
    case "repeat.remove": return `${who} removed a repeating task: ${String(args.title ?? "")}${refused}`;
    case "settings.half_price": return `${who} changed which work waits for half price${refused}`;
    case "town.stop": return `${who} stopped the Town for now${refused}`;
    case "memory.check": return Number(args.found) + Number(args.rules) > 0
      ? `${who} looked in its memory before starting and took ${Number(args.found) + Number(args.rules)} thing${Number(args.found) + Number(args.rules) === 1 ? "" : "s"} along`
      : `${who} looked in its memory before starting: nothing there yet`;
    case "memory.add": return `${target || "An agent"} will remember ${args.kind === "works" ? "what worked" : "what went wrong"}`;
    case "memory.drop": return `${target || "An agent"} dropped a memory that didn't help`;
    case "memory.forget": return `${who} made ${target || "an agent"} forget something${refused}`;
    case "memory.restore": return `${who} brought back a memory of ${target || "an agent"}${refused}`;
    case "knowledge.fact": return `${who} kept a checked fact${refused}`;
    case "knowledge.note": return `${who} added a note for the agents${refused}`;
    case "knowledge.edit": return `${who} corrected what the Town knows${refused}`;
    case "knowledge.confirm": return `${who} confirmed a fact${refused}`;
    case "knowledge.remove": return `${who} removed something from what the Town knows${refused}`;
    case "knowledge.restore": return `${who} brought back something the Town knew${refused}`;
    case "paper.open": return `${who} opened a paper trade${refused}`;
    case "media.render": return `${who} rendered a video${refused}`;
    case "agent.limit": return args.usd == null ? `${who} took ${target || "an agent"}'s own limit away${refused}` : `${who} limited ${target || "an agent"} to $${String(args.usd)} a month${refused}`;
    case "permission.grant": return `${who} gave ${target || "an agent"} a right: ${String(args.capability ?? "?")}${refused}`;
    case "permission.revoke": return `${who} took a right away from an agent${refused}`;
    case "gateway.model.invoke": return `${who} asked ${args.local ? "the free local model" : "a model"}: ${String(args.purpose ?? "a step")}${refused}`;
    case "gateway.web.search": return `${who} searched the web${refused}`;
    case "gateway.web.fetch": return `${who} read a web page${refused}`;
    case "report.submit": return `${who} handed in a report${refused}`;
    case "ledger.record": return `${who} booked ${String(args.kind ?? "money").replace("_", " ")} of ${String(args.currency ?? "EUR")} ${String(args.amount ?? "?")} for ${target || "the Town"}${refused}`;
    case "ledger.internal": return `${who} booked an internal payment of EUR ${String(args.amount ?? "?")}${refused}`;
    case "ledger.reverse": return `${who} reversed a ledger entry${refused}`;
    case "budget.limit": return `${who} changed a monthly limit to ${String(args.to ?? "?")}`;
    case "backup.run": return e.outcome === "failed" ? "A backup failed" : `${who} made a backup`;
    case "data.export": return `${who} exported the Town's data`;
    case "budget.reset": return `${who} topped up credits and started the model cap again${refused}`;
    case "kill_switch.set": return `${who} set a kill switch${refused}`;
    case "kill_switch.clear": return `${who} cleared a kill switch${refused}`;
    case "runtime.halt": return `The agent runtime was halted${e.outcome === "failed" ? " only partly: check Paperclip" : ""}`;
    case "runtime.reopen": return `The agent runtime reopened${refused}`;
    case "townhall.call": return `${who} called a Townhall${refused}`;
    case "townhall.propose": return `${who} put ${String(args.proposals ?? 0)} proposal(s) to the Townhall${refused}`;
    case "townhall.audit": return `${who} reviewed the Townhall proposals${Number(args.dissent ?? 0) ? `, with ${String(args.dissent)} dissent` : ""}${refused}`;
    case "townhall.decide": return `${who} ${String(args.decision ?? "decided")} a Townhall proposal${refused}`;
    case "townhall.close": return `${who} closed the Townhall${refused}`;
    case "townhall.cancel": return `${who} cancelled the Townhall${refused}`;
    case "agent.token.issue": return `${who} issued a key for ${target || "an agent"}`;
    case "api.owner_route": return "A request without your login was refused";
    case "api.cross_origin": return "A request from another website was refused";
    case "owner.login": return e.outcome === "refused" ? "A login attempt was refused" : "You logged in";
    default: return `${who}: ${e.action}${refused}`;
  }
}
