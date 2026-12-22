import type { Agent, Task, TownEvent } from "../api";
import type { Place } from "./sim";

/**
 * Short trips agents make because something real just happened (joe, 20 Dec 2026:
 * agents hand out work and call meetings, so they should move more). Every trip
 * comes from a live Town event, never at random (joe's rule, 14 Dec 2026): the
 * agent walks there, stays a while, then walks home.
 */
export interface Errand { agentId: string; place: Place; note: string; until: number }

/** How long an errand lasts, walk there included. */
export const ERRAND_MS = 45_000;

const quote = (s: string) => `"${s.length > 48 ? `${s.slice(0, 47)}…` : s}"`;

/** The latest errand per agent, from events newer than ERRAND_MS. Pure: same events and time, same errands. */
export function errandsFrom(events: readonly TownEvent[], agents: readonly Agent[], tasks: readonly Task[], now: number): Map<string, Errand> {
  const out = new Map<string, Errand>();
  const byId = new Map(agents.filter((a) => a.status === "active").map((a) => [a.id, a]));
  const taskOf = (id: string | null) => (id ? tasks.find((t) => t.id === id) : undefined);
  const chief = agents.find((a) => a.role === "chief_of_staff" && a.status === "active");
  const set = (agentId: string | undefined, place: Place, note: string, at: number) => {
    if (!agentId || !byId.has(agentId)) return;
    out.set(agentId, { agentId, place, note, until: at + ERRAND_MS });
  };
  for (const e of events) {
    if (e.outcome !== "succeeded") continue;
    const at = Date.parse(e.occurred_at);
    if (!Number.isFinite(at) || now - at > ERRAND_MS || at - now > 5_000) continue;
    const actor = e.actor_type === "agent" && e.actor_id ? byId.get(e.actor_id) : undefined;
    const args = e.args_summary ?? {};
    switch (e.action) {
      case "task.create": {
        // Whoever creates the task carries it to the team that will do it; tasks from you or the Town go via the Chief of Staff.
        const t = taskOf(e.target_id);
        if (!t) break;
        // A Townhall task that went straight to an agent is picked up at the hall instead (see townhall.decide).
        if (args.via === "townhall" && events.some((d) => d.action === "townhall.decide" && d.args_summary?.taskId === t.id && typeof d.args_summary?.assignedTo === "string")) break;
        const by = actor ?? chief;
        if (!by || by.department_id === t.department_id) break;
        set(by.id, { kind: "dept", id: t.department_id }, `Handing over ${quote(t.title)}`, at);
        break;
      }
      case "task.transition": {
        const t = taskOf(e.target_id);
        if (!t || !actor) break;
        if (args.to === "review") set(actor.id, { kind: "audit" }, `Handing in ${quote(t.title)} for review`, at);
        else if (args.from === "review" && actor.role === "auditor") set(actor.id, { kind: "dept", id: t.department_id }, `Bringing back the review of ${quote(t.title)}`, at);
        break;
      }
      case "townhall.call":
        // A Townhall is called: department heads walk over to it.
        for (const a of byId.values()) if (a.role === "department_head") set(a.id, { kind: "hall" }, `Going to ${String(args.title ?? "the Townhall")}`, at);
        break;
      case "townhall.decide":
        // An approved proposal: the agent who gets the work comes to the hall to pick it up.
        if (args.decision === "approved" && typeof args.assignedTo === "string") set(args.assignedTo, { kind: "hall" }, "Picking up new work at the Townhall", at);
        break;
    }
  }
  for (const [id, er] of out) if (er.until <= now) out.delete(id);
  return out;
}
