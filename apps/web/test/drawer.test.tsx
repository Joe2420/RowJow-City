import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidePanel } from "../src/console/Drawer";
import { useTown } from "../src/store";

const agent = { id: "a1", display_name: "Scout", role: "specialist", department_id: "d1", status: "active", mission: "Finds the best free tools.", parent_agent_id: null, runtime_agent_id: null };
const task = (id: string, title: string, status: string) => ({ id, title, status, department_id: "d1", lead_agent_id: null, assignees: ["a1"], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: null, updated_at: "2026-12-17T10:00:00Z" });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
  useTown.setState({
    departments: [{ id: "d1", name: "Research and Strategy", purpose: "Looks things up." }],
    agents: [agent],
    tasks: [task("t1", "Compare backtesters", "in_progress"), task("t2", "Old digest", "completed")],
    approvals: [], killSwitches: [], meetings: [], stop: null, pnl: null, selection: null, trail: [],
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("details window", () => {
  it("splits a department into tabs and shows its numbers at a glance", () => {
    render(<SidePanel />);
    useTown.getState().select({ kind: "department", id: "d1" });
    return screen.findByRole("heading", { name: "Research and Strategy" }).then(() => {
      expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
      expect(screen.getByText("open tasks")).toBeTruthy();
      expect(screen.getByText("Looks things up.")).toBeTruthy();
      fireEvent.click(screen.getByRole("tab", { name: /Work/ }));
      expect(screen.getByLabelText("New task for this department")).toBeTruthy();
      expect(screen.getByText("Compare backtesters")).toBeTruthy();
    });
  });

  it("goes from a department to an agent and back again", async () => {
    render(<SidePanel />);
    useTown.getState().select({ kind: "department", id: "d1" });
    // The tab used last time (Work, in the test above) is remembered; go back to Overview.
    fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: /Scout/ }));
    expect(await screen.findByRole("heading", { name: "Scout" })).toBeTruthy();
    expect(screen.getByText("Finds the best free tools.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Tasks/ }));
    expect(within(screen.getByRole("tabpanel")).getByText("Old digest")).toBeTruthy();
  });

  it("has a Back button, Escape closes it, and the width is remembered", async () => {
    render(<SidePanel />);
    useTown.getState().select({ kind: "department", id: "d1" });
    useTown.getState().select({ kind: "agent", id: "a1" });
    fireEvent.click(await screen.findByTitle("Back"));
    expect(await screen.findByRole("heading", { name: "Research and Strategy" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("separator", { name: "Window width" }), { key: "ArrowLeft" });
    expect(Number(localStorage.getItem("rowjow.drawer.width"))).toBeGreaterThan(0);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useTown.getState().selection).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Details" })).toBeNull();
  });

  it("shows what an agent remembers, and lets the owner make it forget", async () => {
    const m = { id: "m1", kind: "works", source: "auditor", text: "Open with a table.", taskId: "t2", taskTitle: "Old digest", createdAt: "2026-12-26T10:00:00Z", removedWhy: null, used: 6, reviewed: 5, back: 1 };
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") posts.push(`${url} ${init.body}`);
      return new Response(JSON.stringify(String(url).endsWith("/memory") ? { checks: 7, memories: [m, { ...m, id: "m2", kind: "avoid", source: "owner", text: "Too long." }, { ...m, id: "m3", text: "Use bullet points.", removedWhy: "It didn't help." }] } : String(url).includes("/api/lessons?") ? [] : {}));
    }));
    render(<SidePanel />);
    useTown.getState().select({ kind: "agent", id: "a1" });
    fireEvent.click(await screen.findByRole("tab", { name: "Memory" }));
    expect(await screen.findByText("Open with a table.")).toBeTruthy();
    expect(screen.getByText(/It has done that for 7 tasks/)).toBeTruthy();
    expect(screen.getByText("Your words")).toBeTruthy();
    expect(screen.getAllByText(/used for 6 tasks, 1 of 5 reviewed came back/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Bring back: Use bullet points.", hidden: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Forget: Open with a table." }));
    await waitFor(() => expect(posts).toContain('/api/memories/m1/forget {"gone":true}'));
    fireEvent.click(screen.getByRole("tab", { name: "Overview" })); // the window reopens on the last tab used
  });

  it("shows what an agent learned, with a switch for each lesson", async () => {
    const lesson = { id: "l1", text: "Date every figure.", status: "kept", result: "Sent back with it: 0 of 5 tasks. Before: 2 of 6.", tried: 5, before_tasks: 6, before_back: 2, source_task_id: "t2", source_title: "Old digest", created_at: "2026-12-22T10:00:00Z" };
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/lessons")) calls.push(`${init?.method} ${url} ${init?.body ?? ""}`.trim());
      return new Response(JSON.stringify(String(url).endsWith("/memory") ? { checks: 0, memories: [] } : String(url).includes("/api/lessons?") ? [lesson, { ...lesson, id: "l2", text: "Shorter summaries.", status: "dropped" }] : {}));
    }));
    render(<SidePanel />);
    useTown.getState().select({ kind: "agent", id: "a1" });
    fireEvent.click(await screen.findByRole("tab", { name: "Memory" }));
    expect(await screen.findByText("Date every figure.")).toBeTruthy();
    expect(screen.getAllByText(/Sent back with it: 0 of 5/)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Switch on: Shorter summaries." })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch off: Date every figure." }));
    await waitFor(() => expect(calls).toContain('POST /api/lessons/l1/switch {"on":false}'));
    fireEvent.click(screen.getByRole("tab", { name: "Overview" })); // the window reopens on the last tab used
  });

  it("lets the owner write, compare and go back between an agent's instructions", async () => {
    const calls: string[] = [];
    const view = { usesModel: true, currentId: "v2", without: { tasks: 4, back: 2, costUsd: 0.4 }, versions: [
      { id: "v2", no: 2, text: "Use a table.", createdAt: "2026-12-25T10:00:00Z", tasks: 0, back: 0, costUsd: null },
      { id: "v1", no: 1, text: "Keep it short.", createdAt: "2026-12-24T10:00:00Z", tasks: 6, back: 1, costUsd: 0.31 },
    ] };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "GET" && String(url).includes("/instructions")) calls.push(`${init?.method} ${url} ${init?.body ?? ""}`);
      return new Response(JSON.stringify(String(url).endsWith("/instructions") ? view : []));
    }));
    render(<SidePanel />);
    useTown.getState().select({ kind: "agent", id: "a1" });
    fireEvent.click(await screen.findByRole("tab", { name: "Instructions" }));
    const box = await screen.findByLabelText("Your instructions") as HTMLTextAreaElement;
    expect(box.value).toBe("Use a table.");
    expect((screen.getByRole("button", { name: "Save as a new version" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/1 of 6 tasks sent back/)).toBeTruthy();
    expect(screen.getByText(/2 of 4 tasks sent back/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use version 1" }));
    await waitFor(() => expect(calls).toContain('POST /api/agents/a1/instructions/use {"versionId":"v1"}'));
    fireEvent.click(screen.getByRole("button", { name: "Work without instructions" }));
    await waitFor(() => expect(calls).toContain('POST /api/agents/a1/instructions/use {"versionId":null}'));
    fireEvent.change(box, { target: { value: "Use a table and a chart." } });
    fireEvent.click(screen.getByRole("button", { name: "Save as a new version" }));
    await waitFor(() => expect(calls).toContain('POST /api/agents/a1/instructions {"text":"Use a table and a chart."}'));
  });

  it("shows an agent's results, and lets the owner change its rights and limit or retire it", async () => {
    const calls: string[] = [];
    const profile = {
      results: { finished: 9, reviewed: 10, back: 2, costUsd: 3.5, reviewsDone: 0, reviewsBack: 0 },
      weeks: [{ week: "2026-12-15", finished: 4, back: 1, costUsd: 1.5 }, { week: "2026-12-22", finished: 5, back: 1, costUsd: 2 }],
      rights: [
        { capability: "web.search", description: "Run a web search", gate: null, scope: null, scopeType: null, scopeId: null, grantId: "g1" },
        { capability: "media.publish", description: "Upload or publish media", gate: "External communication", scope: "Research and Strategy", scopeType: "department", scopeId: "d1", grantId: null },
      ],
      limit: { usd: 5, spentUsd: 3.5 },
      recent: [{ seq_no: "9", occurred_at: "2026-12-25T10:00:00Z", actor_type: "agent", actor_id: "a1", action: "gateway.web.search", target_type: "task", target_id: "t2", outcome: "succeeded", args_summary: {} }],
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "GET") calls.push(`${init?.method} ${url} ${init?.body ?? ""}`);
      return new Response(JSON.stringify(String(url).endsWith("/profile") ? profile : String(url) === "/api/agents" ? useTown.getState().agents : []));
    }));
    vi.stubGlobal("confirm", () => true);
    render(<SidePanel />);
    useTown.getState().select({ kind: "agent", id: "a1" });
    fireEvent.click(await screen.findByRole("tab", { name: "Results" }));
    expect(await screen.findByText("2 of 10")).toBeTruthy();
    expect(screen.getByText(/searched the web/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Rights" }));
    expect(await screen.findByText(/asks you each time/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take away: Run a web search" }));
    await waitFor(() => expect(calls).toContain("POST /api/grants/g1/revoke {}"));
    fireEvent.click(screen.getByRole("button", { name: "Give back: Upload or publish media" }));
    await waitFor(() => expect(calls).toContain('POST /api/agents/a1/grants {"capability":"media.publish","scopeType":"department","scopeId":"d1"}'));
    fireEvent.change(screen.getByLabelText("Its own limit, $ a month"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limit" }));
    await waitFor(() => expect(calls).toContain('POST /api/agents/a1/limit {"usd":8}'));
    fireEvent.click(screen.getByRole("button", { name: "Remove limit" }));
    await waitFor(() => expect(calls).toContain('POST /api/agents/a1/limit {"usd":null}'));
    useTown.setState({ tasks: [] });
    fireEvent.click(await screen.findByRole("button", { name: "Retire this agent" }));
    await waitFor(() => expect(calls).toContain('POST /api/agents/a1/status {"status":"retired"}'));
  });

  it("lets the owner change, staff and close a department of their own, but not a built-in one", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "GET" && String(url).includes("/api/departments")) calls.push(`${init?.method} ${url} ${init?.body ?? ""}`);
      return new Response(JSON.stringify(String(url) === "/api/departments" ? useTown.getState().departments : String(url).includes("/api/departments") ? { ok: true } : []));
    }));
    vi.stubGlobal("prompt", () => "Not needed");
    useTown.setState({ departments: [{ id: "d1", name: "Research and Strategy", purpose: "", built_in: true }, { id: "d5", name: "Customer Care", purpose: "Answers customers." }] });
    render(<SidePanel />);
    useTown.getState().select({ kind: "department", id: "d5" });
    fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("Agent name (optional)"), { target: { value: "Scout" } });
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(calls).toContain('POST /api/departments/d5/hire {"name":"Scout"}'));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Support" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toContain('PATCH /api/departments/d5 {"name":"Support","purpose":"Answers customers.","successMetrics":[],"operatingRules":"","riskNotes":""}'));
    fireEvent.click(screen.getByRole("button", { name: "Close department" }));
    await waitFor(() => expect(calls).toContain('POST /api/departments/d5/close {"reason":"Not needed"}'));
    useTown.getState().select({ kind: "department", id: "d1" });
    fireEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Hire" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close department" })).toBeNull();
  });
});
