import { describe, expect, it } from "vitest";
import type { Agent, Task, TownEvent } from "../src/api";
import { AUDIT, AUDIT_AVENUE, HALL, ISLAND_RADIUS, avenueAngle, crowd, departmentSpots, townPlan, walkPath } from "../src/town/layout";
import { agentViews, inTown, describe as describeEvent, resourcesFor } from "../src/town/sim";
import { ERRAND_MS, errandsFrom } from "../src/town/errands";

const agent = (id: string, over: Partial<Agent> = {}): Agent => ({
  id, display_name: id, role: "specialist", department_id: "d1", status: "active", mission: "", parent_agent_id: null, runtime_agent_id: null, ...over,
});
const task = (id: string, status: string, assignees: string[], over: Partial<Task> = {}): Task => ({
  id, title: id, status, department_id: "d1", lead_agent_id: null, assignees, priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: null, updated_at: "", ...over,
});
const ev = (action: string, outcome = "succeeded", extra: Partial<TownEvent> = {}): TownEvent => ({
  seq_no: "1", occurred_at: "", actor_type: "owner", actor_id: null, action, target_type: null, target_id: null, outcome, args_summary: {}, ...extra,
});

describe("town layout", () => {
  it("keeps the Townhall at the centre and Audit & Review on its own avenue, outside every department", () => {
    expect(HALL).toEqual([0, 0]);
    const spots = departmentSpots(["a", "b", "c", "d", "e", "f", "g"]);
    expect(spots.every((s) => s.avenue !== AUDIT_AVENUE)).toBe(true);
    for (const s of spots) expect(Math.hypot(s.pos[0] - AUDIT[0], s.pos[1] - AUDIT[1])).toBeGreaterThan(8);
    expect(Math.hypot(...AUDIT)).toBeGreaterThan(15);
  });

  it("never moves an existing department when a new one is added", () => {
    const before = departmentSpots(["a", "b", "c"]);
    const after = departmentSpots(["a", "b", "c", "d"]);
    expect(after.slice(0, 3)).toEqual(before);
  });

  it("gives departments distinct spots that do not overlap", () => {
    const spots = departmentSpots([...Array(12).keys()].map(String));
    for (let i = 0; i < spots.length; i++)
      for (let j = i + 1; j < spots.length; j++)
        expect(Math.hypot(spots[i]!.pos[0] - spots[j]!.pos[0], spots[i]!.pos[1] - spots[j]!.pos[1])).toBeGreaterThan(7);
  });

  it("spaces people in a crowd and walks them along the ring road", () => {
    const a = crowd([0, 0], 5, 0), b = crowd([0, 0], 5, 1);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(1);
    const p = walkPath([25, 0], [0, 25]);
    expect(p[0]).toEqual([25, 0]);
    expect(p.at(-1)).toEqual([0, 25]);
    expect(avenueAngle(6) - avenueAngle(0)).toBeCloseTo(Math.PI * 2);
  });
});

describe("what agents are doing", () => {
  it("derives moods from real tasks, the most pressing first", () => {
    const v = agentViews([agent("a"), agent("b"), agent("c"), agent("d")], [
      task("t1", "in_progress", ["a"]), task("t2", "blocked", ["a"]),
      task("t3", "awaiting_approval", ["b"]), task("t4", "review", ["c"]),
    ], null);
    const by = Object.fromEntries(v.map((x) => [x.id, x]));
    expect(by.a).toMatchObject({ mood: "blocked", taskTitle: "t2" });
    expect(by.b).toMatchObject({ mood: "waiting", place: { kind: "hall" } });
    expect(by.c).toMatchObject({ mood: "review", place: { kind: "home" } });
    expect(by.d).toMatchObject({ mood: "idle", place: { kind: "home" } });
  });

  it("shows queued work, the auditor reviewing and the head overseeing", () => {
    const people = [agent("r"), agent("au", { role: "auditor" }), agent("h", { role: "department_head" }), agent("h2", { role: "department_head", department_id: "d2" })];
    let by = Object.fromEntries(agentViews(people, [task("t", "assigned", ["r"])], null).map((x) => [x.id, x]));
    expect(by.r).toMatchObject({ mood: "queued", place: { kind: "home" } });
    expect(by.h).toMatchObject({ mood: "overseeing", taskTitle: "t" });
    expect(by.h2!.mood).toBe("idle");
    expect(by.au).toMatchObject({ mood: "idle", place: { kind: "audit" } });
    by = Object.fromEntries(agentViews(people, [task("t", "review", ["r"])], null).map((x) => [x.id, x]));
    expect(by.au).toMatchObject({ mood: "reviewing", place: { kind: "audit" }, taskTitle: "t" });
    expect(by.r).toMatchObject({ mood: "review", place: { kind: "home" } });
  });

  it("shows everyone paused during an emergency stop and hides retired agents", () => {
    const v = agentViews([agent("a"), agent("r", { status: "retired" })], [task("t", "in_progress", ["a"])], { globalStop: true, stopFile: false });
    expect(v).toHaveLength(1);
    expect(v[0]!.mood).toBe("paused");
  });

  it("puts auditors at Audit & Review and the Chief of Staff at the Townhall", () => {
    const v = agentViews([agent("x", { role: "auditor" }), agent("y", { role: "chief_of_staff" })], [], null);
    expect(v.map((a) => a.place.kind)).toEqual(["audit", "hall"]);
  });
});

describe("live events", () => {
  it("refetches only what an event changed", () => {
    expect(resourcesFor(ev("task.transition"))).toEqual(["tasks"]);
    expect(resourcesFor(ev("approval.approve"))).toEqual(["approvals", "tasks"]);
    expect(resourcesFor(ev("system.stop.set"))).toEqual(["stop", "agents"]);
    expect(resourcesFor(ev("task.transition", "refused"))).toEqual([]);
    expect(resourcesFor(ev("owner.login"))).toEqual([]);
  });

  it("describes events in plain English and flags refusals", () => {
    const names = new Map([["ag1", "Scout"]]);
    expect(describeEvent(ev("system.stop.set"), names)).toBe("You pressed the emergency stop");
    expect(describeEvent(ev("task.transition", "refused", { actor_type: "agent", actor_id: "ag1", args_summary: { to: "in_progress" } }), names)).toBe("Scout moved a task to in progress (refused)");
    expect(describeEvent(ev("runtime.halt", "failed"), names)).toContain("only partly");
    expect(describeEvent(ev("agent.instructions", "succeeded", { target_id: "ag1", args_summary: { version: 2 } }), names)).toBe("You gave Scout version 2 of your instructions");
    expect(describeEvent(ev("agent.instructions", "succeeded", { target_id: "ag1", args_summary: { version: null } }), names)).toBe("You took your instructions for Scout away");
  });
});

describe("villages", () => {
  const base = ["a", "b", "c", "t", "e"].map((id) => ({ id, parent_id: null }));
  const kids = ["j", "d", "ac", "lab", "bt", "mi"].map((id) => ({ id, parent_id: "t" }));

  it("keeps top-level plots where they were when a department gains sub-departments", () => {
    const before = townPlan(base);
    const after = townPlan([...base, ...kids]);
    expect(after.spots).toEqual(before.spots);
  });

  it("puts sub-departments in a village on its own islet, outside the main island and away from Audit", () => {
    const plan = townPlan([...base, ...kids]);
    expect(plan.villages).toHaveLength(1);
    const v = plan.villages[0]!;
    expect(v.parentId).toBe("t");
    expect(v.houses.map((h) => h.id)).toEqual(kids.map((k) => k.id));
    expect(Math.hypot(...v.center)).toBeGreaterThan(ISLAND_RADIUS + 10);
    expect(v.avenue).not.toBe(AUDIT_AVENUE);
    expect(plan.home.get("t")).toEqual(v.center);
    for (const h of v.houses) {
      expect(plan.home.get(h.id)).toEqual(h.pos);
      expect(Math.hypot(h.pos[0] - v.center[0], h.pos[1] - v.center[1])).toBeLessThan(v.radius - 2);
      expect(plan.accentIndex.get(h.id)).toBe(plan.accentIndex.get("t"));
    }
  });

  it("gives houses distinct spots clear of the hall, and never moves a house when another is added", () => {
    const many = [...Array(14).keys()].map((i) => ({ id: `k${i}`, parent_id: "t" }));
    const v = townPlan([...base, ...many]).villages[0]!;
    expect(v.houses).toHaveLength(14);
    for (const h of v.houses) expect(Math.hypot(h.pos[0] - v.center[0], h.pos[1] - v.center[1])).toBeGreaterThan(6);
    for (let i = 0; i < v.houses.length; i++)
      for (let j = i + 1; j < v.houses.length; j++)
        expect(Math.hypot(v.houses[i]!.pos[0] - v.houses[j]!.pos[0], v.houses[i]!.pos[1] - v.houses[j]!.pos[1])).toBeGreaterThan(4.9);
    const fewer = townPlan([...base, ...many.slice(0, 5)]).villages[0]!;
    expect(v.houses.slice(0, 5)).toEqual(fewer.houses);
  });

  it("treats a department whose parent is missing as top-level", () => {
    const plan = townPlan([...base, { id: "orphan", parent_id: "gone" }]);
    expect(plan.spots.map((s) => s.id)).toContain("orphan");
    expect(plan.villages).toHaveLength(0);
  });
});

describe("townhall in the town", () => {
  const meeting = (status: "preparing" | "auditing" | "open") => ({ id: "m", title: "Townhall", status, created_at: "", closed_at: null, proposals: 0, pending: 0, dissent: 0 });
  const chief = agent("cos", { role: "chief_of_staff", department_id: null });
  const aud = agent("aud", { role: "auditor" });

  it("the Chief of Staff works at the hall while preparing, then the auditor reviews there", () => {
    let v = agentViews([chief, aud], [], null, [meeting("preparing")]);
    expect(v.find((x) => x.id === "cos")).toMatchObject({ mood: "working", place: { kind: "hall" }, taskTitle: "Preparing Townhall" });
    expect(v.find((x) => x.id === "aud")).toMatchObject({ mood: "idle", place: { kind: "audit" } });
    v = agentViews([chief, aud], [], null, [meeting("auditing")]);
    expect(v.find((x) => x.id === "cos")).toMatchObject({ mood: "idle", place: { kind: "hall" } });
    expect(v.find((x) => x.id === "aud")).toMatchObject({ mood: "reviewing", place: { kind: "hall" } });
  });

  it("refetches meetings on townhall events, and tasks too when a decision creates one", () => {
    expect(resourcesFor(ev("townhall.propose"))).toEqual(["townhall"]);
    expect(resourcesFor(ev("townhall.decide"))).toEqual(["townhall", "tasks"]);
    expect(describeEvent(ev("townhall.audit", "succeeded", { actor_type: "agent", actor_id: "aud", args_summary: { dissent: 1 } }), new Map([["aud", "Auditor"]]))).toBe("Auditor reviewed the Townhall proposals, with 1 dissent");
  });
});

describe("errands: agents walk when something real happens", () => {
  const T0 = Date.parse("2026-12-20T12:00:00Z");
  const at = (ms: number) => new Date(T0 + ms).toISOString();
  const chief = agent("cos", { role: "chief_of_staff", department_id: null });
  const aud = agent("aud", { role: "auditor", department_id: "audit" });
  const head = agent("head", { role: "department_head", department_id: "d2" });
  const res = agent("res", { department_id: "d1" });
  const people = [chief, aud, head, res];
  const work = task("t", "assigned", ["res"], { department_id: "d1", title: "Find tools" });

  it("the Chief of Staff carries a new task from you to its department, then goes back", () => {
    const events = [ev("task.create", "succeeded", { occurred_at: at(0), target_id: "t" })];
    let er = errandsFrom(events, people, [work], T0 + 1000);
    expect(er.get("cos")).toMatchObject({ place: { kind: "dept", id: "d1" }, note: 'Handing over "Find tools"' });
    expect(agentViews(people, [work], null, [], er).find((v) => v.id === "cos")).toMatchObject({ mood: "errand", place: { kind: "dept", id: "d1" } });
    er = errandsFrom(events, people, [work], T0 + ERRAND_MS + 1);
    expect(er.size).toBe(0);
    expect(agentViews(people, [work], null, [], er).find((v) => v.id === "cos")).toMatchObject({ place: { kind: "hall" } });
  });

  it("an author walks to Audit to hand in work, and the auditor brings the verdict back", () => {
    const events = [
      ev("task.transition", "succeeded", { occurred_at: at(0), actor_type: "agent", actor_id: "res", target_id: "t", args_summary: { from: "in_progress", to: "review" } }),
      ev("task.transition", "succeeded", { occurred_at: at(500), actor_type: "agent", actor_id: "aud", target_id: "t", args_summary: { from: "review", to: "done" } }),
    ];
    const er = errandsFrom(events, people, [work], T0 + 1000);
    expect(er.get("res")?.place).toEqual({ kind: "audit" });
    expect(er.get("aud")?.place).toEqual({ kind: "dept", id: "d1" });
  });

  it("department heads go to a Townhall when it is called and sit in while it is held", () => {
    const er = errandsFrom([ev("townhall.call", "succeeded", { occurred_at: at(0), args_summary: { title: "Townhall 3" } })], people, [], T0 + 1000);
    expect(er.get("head")).toMatchObject({ place: { kind: "hall" }, note: "Going to Townhall 3" });
    const m = { id: "m", title: "Townhall 3", status: "auditing" as const, created_at: "", closed_at: null, proposals: 0, pending: 0, dissent: 0 };
    expect(agentViews(people, [], null, [m]).find((v) => v.id === "head")).toMatchObject({ mood: "meeting", place: { kind: "hall" } });
  });

  it("the agent who gets an approved Townhall task picks it up at the hall instead of the Chief walking it over", () => {
    const events = [
      ev("task.create", "succeeded", { occurred_at: at(0), target_id: "t", args_summary: { via: "townhall" } }),
      ev("townhall.decide", "succeeded", { occurred_at: at(0), args_summary: { decision: "approved", taskId: "t", assignedTo: "res" } }),
    ];
    const er = errandsFrom(events, people, [work], T0 + 1000);
    expect(er.get("res")?.place).toEqual({ kind: "hall" });
    expect(er.has("cos")).toBe(false);
  });

  it("ignores old, refused and unknown events, and never moves a stopped or paused agent", () => {
    expect(errandsFrom([ev("task.create", "refused", { occurred_at: at(0), target_id: "t" })], people, [work], T0 + 1000).size).toBe(0);
    expect(errandsFrom([ev("task.create", "succeeded", { occurred_at: at(-ERRAND_MS - 1), target_id: "t" })], people, [work], T0).size).toBe(0);
    expect(errandsFrom([ev("task.create", "succeeded", { occurred_at: at(0), target_id: "missing" })], people, [work], T0).size).toBe(0);
    const er = errandsFrom([ev("task.create", "succeeded", { occurred_at: at(0), target_id: "t" })], people, [work], T0 + 1000);
    expect(agentViews(people, [work], { globalStop: true, stopFile: false }, [], er).find((v) => v.id === "cos")?.mood).toBe("paused");
  });
});

describe("closed departments", () => {
  it("their agents leave the map; the whole town's agents stay", () => {
    const agents = [{ id: "a", department_id: "open" }, { id: "b", department_id: "closed" }, { id: "c", department_id: null }] as never;
    expect(inTown(agents, [{ id: "open", name: "Open" }]).map((a) => a.id)).toEqual(["a", "c"]);
  });
});
