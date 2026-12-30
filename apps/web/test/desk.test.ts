import { describe, expect, it } from "vitest";
import { relTime } from "../src/console/Trading";

describe("live desk times", () => {
  it("says how long ago, or how soon", () => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    expect(relTime("2026-12-30T12:00:20Z", now)).toBe("now");
    expect(relTime("2026-12-30T11:56:00Z", now)).toBe("4 min ago");
    expect(relTime("2026-12-30T09:00:00Z", now)).toBe("3 h ago");
    expect(relTime("2026-12-27T12:00:00Z", now)).toBe("3 d ago");
    expect(relTime("2026-12-30T12:40:00Z", now)).toBe("in 40 min");
  });
});

import { clampMove, deskLayout, hits } from "../src/console/TradingFloor";

describe("trading floor", () => {
  it("lays out desks in one or two rows and keeps them apart", () => {
    expect(deskLayout(3)).toHaveLength(3);
    expect(new Set(deskLayout(3).map((b) => b.y)).size).toBe(1);
    const eight = deskLayout(11);
    expect(eight).toHaveLength(8);
    expect(new Set(eight.map((b) => b.y)).size).toBe(2);
    for (const a of eight) for (const b of eight) if (a !== b) expect(hits(a, b.x + 1, b.y + 1)).toBe(false);
  });
  it("keeps the walker in the room and out of the desks, sliding along them", () => {
    const desk = { x: 100, y: 300, w: 120, h: 44 };
    expect(clampMove({ x: 50, y: 400 }, { x: -100, y: 400 }, [])).toEqual({ x: 24, y: 400 });
    expect(clampMove({ x: 160, y: 360 }, { x: 160, y: 330 }, [desk])).toEqual({ x: 160, y: 360 });
    // Moving diagonally into the desk keeps the sideways part.
    expect(clampMove({ x: 160, y: 360 }, { x: 170, y: 330 }, [desk])).toEqual({ x: 170, y: 360 });
  });
});

import { currentTask, deskAgentFor } from "../src/console/DepartmentOffice";
import { isTradingVillage } from "../src/console/OfficeOverlay";
import type { Agent, Task } from "../src/api";

describe("department offices", () => {
  const task = (id: string, status: string, updated: string, extra: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, status, department_id: "d1", lead_agent_id: "a1", assignees: [], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: null, updated_at: updated, ...extra });
  it("puts each agent on its most active task", () => {
    const tasks = [task("1", "assigned", "2026-12-30T10:00:00Z"), task("2", "in_progress", "2026-12-29T10:00:00Z", { status_note: "reading sources" }), task("3", "completed", "2026-12-30T11:00:00Z")];
    expect(currentTask("a1", tasks)!.id).toBe("2");
    const agent: Agent = { id: "a1", display_name: "Researcher", role: "specialist", department_id: "d1", status: "active", mission: "", parent_agent_id: null, runtime_agent_id: null };
    expect(deskAgentFor(agent, "Research", tasks, null)).toMatchObject({ status: "working", doing: "Working on: Task 2. reading sources" });
    expect(deskAgentFor(agent, "Research", [], null)).toMatchObject({ status: "idle", doing: "No task right now" });
    expect(deskAgentFor({ ...agent, status: "paused" }, "Research", tasks, null)).toMatchObject({ status: "off", doing: "Paused" });
  });
  it("sends the Trading village's houses to the trading floor", () => {
    const ds = [{ id: "t", name: "Trading OS", parent_id: null }, { id: "b", name: "Backtesting", parent_id: "t" }, { id: "r", name: "Research and Strategy", parent_id: null }];
    expect(isTradingVillage("t", ds)).toBe(true);
    expect(isTradingVillage("b", ds)).toBe(true);
    expect(isTradingVillage("r", ds)).toBe(false);
  });
});

describe("backtest crew lines", () => {
  it("says what the critic did", async () => {
    const { describe: line } = await import("../src/town/sim.js");
    const ev = (action: string, args: Record<string, unknown>) => ({ action, args_summary: args, actor_type: "system", actor_id: null, target_id: null, outcome: "succeeded" }) as never;
    expect(line(ev("backtest.critic_review", { name: "Turtle", verdict: "broken" }), new Map())).toBe("The critic broke Turtle");
    expect(line(ev("backtest.library_pass", { agent: "indicators", tested: 4 }), new Map())).toBe("The indicator tester finished a pass: 4 checked");
  });
});
