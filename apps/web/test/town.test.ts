import { describe, expect, it } from "vitest";
import type { Agent, Task, TownEvent } from "../src/api";
import { AUDIT, AUDIT_AVENUE, HALL, avenueAngle, crowd, departmentSpots, walkPath } from "../src/town/layout";
import { agentViews, describe as describeEvent, resourcesFor } from "../src/town/sim";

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
    expect(by.c).toMatchObject({ mood: "review", place: { kind: "audit" } });
    expect(by.d).toMatchObject({ mood: "idle", place: { kind: "home" } });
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
  });
});
